import { getTableColumns, getTableName, sql } from 'drizzle-orm';
import { withTenant, type Database } from './client';
import * as schema from './schema';

// A versioned allowlist. Credentials and migration history are never inventory data.
export const inventoryTables = [
  'tenants',
  'users',
  'accounts',
  'rawBlobs',
  'imports',
  'importWriteCounts',
  'events',
  'overrides',
  'brokerStatements',
  'priceSnapshots',
  'openingBalances',
  'savedCalculations',
] as const satisfies readonly (keyof typeof schema)[];
type Group = { count: number; sha256: string };
type Table = (typeof inventoryTables)[number];

/** One snapshot, one tenant. Only the aggregate per table leaves PostgreSQL. */
export async function tenantInventory(database: Database, tenantId: string) {
  try {
    return await withTenant(
      database,
      tenantId,
      async (tx) => {
        // jsonb renders timestamptz in the session time zone. Pin it across providers.
        await tx.execute(sql`set local time zone 'UTC'`);
        const tables = {} as Record<Table, Group>;
        for (const name of inventoryTables) {
          const table = schema[name];
          const tenantColumn = 'tenantId' in table ? table.tenantId : table.id;
          // Hash the actual file bytes independently of the recorded hash. Never
          // construct a JSON representation of a potentially large binary file.
          const columns = Object.values(getTableColumns(table)).map((column) =>
            column.name === 'content'
              ? sql`encode(sha256(${column}), 'hex') as content`
              : sql`${column}`,
          );
          // Sort fixed-width binary row digests so physical order and text collation
          // cannot change the result. Keep duplicates and timestamp precision.
          const result = (await tx.execute(sql`
          select count(*)::text as count,
            encode(sha256(coalesce(string_agg(digest, ''::bytea order by digest), ''::bytea)), 'hex') as sha256,
            pg_catalog.row_security_active(${'svdt.' + getTableName(table)}::regclass) as guarded
          from (
            select sha256(convert_to(to_jsonb(r)::text, 'UTF8')) as digest
            from (select ${sql.join(columns, sql`, `)} from ${table} where ${tenantColumn} = ${tenantId}) r
          ) hashed
        `)) as unknown as { rows: { count: string; sha256: string; guarded: boolean }[] };
          const row = result.rows[0];
          if (!row?.guarded || (name === 'tenants' && row.count !== '1')) throw new Error();
          tables[name] = { count: Number(row.count), sha256: row.sha256 };
        }
        return { format: 'svdt-tenant-v1' as const, tables };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  } catch {
    // A driver error can contain SQL parameters. Never pass it to the caller.
    throw new Error('Tenant inventory unavailable');
  }
}
