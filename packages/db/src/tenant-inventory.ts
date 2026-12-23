import { createHash } from 'node:crypto';
import { getTableColumns, getTableName, sql } from 'drizzle-orm';
import { withTenant, type Database, type Tx } from './client';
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
type Tables = Record<Table, Group>;
export const maxInventoryDetails = 1000;

/** Use the same v1 digest framing during capture and offline verification.
 * Callers supply normalized IDs in ascending order. No row data is needed.
 */
export function inventoryRollup() {
  const groups = inventoryTables.map((name) => ({ name, count: 0, hash: createHash('sha256') }));
  return {
    add(id: string, tables: Tables) {
      for (const group of groups) {
        const row = tables[group.name];
        group.count += row.count;
        group.hash.update(JSON.stringify([id, row.count, row.sha256]));
      }
    },
    finish() {
      const tables = {} as Tables;
      for (const { name, count, hash } of groups) {
        tables[name] = { count, sha256: hash.digest('hex') };
      }
      return tables;
    },
  };
}

/** One snapshot, one tenant. Only the aggregate per table leaves PostgreSQL. */
export async function tenantInventory(database: Database, tenantId: string) {
  try {
    return await withTenant(database, tenantId, (tx) => readTenantTables(tx, tenantId), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  } catch {
    // A driver error can contain SQL parameters. Never pass it to the caller.
    throw new Error('Tenant inventory unavailable');
  }
}

async function readTenantTables(tx: Tx, tenantId: string) {
  // jsonb renders timestamptz in the session time zone. Pin it across providers.
  await tx.execute(sql`set local time zone 'UTC'`);
  const tables = {} as Record<Table, Group>;
  for (const name of inventoryTables) {
    const table = schema[name];
    const tenantColumn = 'tenantId' in table ? table.tenantId : table.id;
    // Hash the actual file bytes independently of the recorded hash. Never
    // construct a JSON representation of a potentially large binary file.
    const columns = Object.values(getTableColumns(table)).map((column) =>
      column.name === 'content' ? sql`encode(sha256(${column}), 'hex') as content` : sql`${column}`,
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
}

// Hashing the mapped columns alone cannot reveal a column that was left behind
// during a copy, or a type change on a table with no rows.
async function checkInventoryLayout(tx: Tx) {
  const expected = new Set<string>();
  for (const name of inventoryTables) {
    const table = schema[name];
    for (const column of Object.values(getTableColumns(table))) {
      expected.add(
        JSON.stringify([
          getTableName(table),
          column.name,
          column.getSQLType(),
          column.notNull,
          column.generatedIdentity ? 'a' : '',
        ]),
      );
    }
  }
  // pg_catalog includes relations hidden by grants. Preserve even zero-column
  // tables and reject new storage layouts until their coverage is reviewed.
  const result = (await tx.execute(sql`
    select c.relname as relation, c.relkind as kind, a.attname as field,
           pg_catalog.format_type(a.atttypid, a.atttypmod) as datatype,
           a.attnotnull as required, a.attidentity as identity, a.attgenerated as generated
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    left join pg_catalog.pg_attribute a
      on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'svdt' and c.relkind in ('r', 'p', 'f', 'm')
  `)) as unknown as {
    rows: {
      relation: string;
      kind: string;
      field: string | null;
      datatype: string | null;
      required: boolean | null;
      identity: string | null;
      generated: string | null;
    }[];
  };
  for (const row of result.rows) {
    if (row.kind !== 'r') throw new Error();
    if (row.relation === 'schema_migrations' || row.relation === 'api_keys') continue;
    if (
      row.generated !== '' ||
      !expected.delete(
        JSON.stringify([row.relation, row.field, row.datatype, row.required, row.identity]),
      )
    )
      throw new Error();
  }
  if (expected.size) throw new Error();
}

// Corrections replay in seq order. A restore can preserve every row and still
// reuse an earlier position on the next write. Never advance or reset the counter.
async function checkCorrectionOrder(tx: Tx) {
  const result = (await tx.execute(sql`
    select s.seqincrement = 1 and not s.seqcycle and s.seqcache = 1
      and s.seqrelid = pg_catalog.pg_get_serial_sequence('svdt.overrides','seq')::regclass
      and state.last_value::numeric + state.is_called::int <= s.seqmax
      and state.last_value::numeric + state.is_called::int > coalesce(history.latest, 0)
      and history.unambiguous as ready
    from pg_catalog.pg_sequence s
    cross join svdt.overrides_seq_seq state
    cross join (
      select max(seq) as latest, count(distinct seq) = count(*) as unambiguous
      from svdt.overrides
    ) history
    where s.seqrelid = 'svdt.overrides_seq_seq'::regclass
  `)) as unknown as { rows: { ready: boolean }[] };
  if (result.rows[0]?.ready !== true) throw new Error();
}

/** Verify the entire roster in one snapshot, including tenants without users.
 * The owner checks layout, order and counts. Compute content digests as the restricted app role.
 */
export async function databaseInventory(
  database: Database,
  expectedIds: readonly string[],
  detail = false,
) {
  try {
    const ids = expectedIds.map((id) => id.toLowerCase()).sort();
    if (
      !ids.length ||
      (detail && ids.length > maxInventoryDetails) ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !/^([0-9a-f]{8})-([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id))
    )
      throw new Error();
    return await database.db.transaction(
      async (tx) => {
        await checkInventoryLayout(tx);
        // Never certify a partial roster or a table hidden by restrictive policies.
        const counts = new Map<Table, number>();
        for (const name of inventoryTables) {
          const table = schema[name];
          const result = (await tx.execute(sql`
          select count(*)::text as count,
                 pg_catalog.row_security_active(${'svdt.' + getTableName(table)}::regclass) as guarded
          from ${table}
        `)) as unknown as { rows: { count: string; guarded: boolean }[] };
          const row = result.rows[0];
          if (row?.guarded !== false || !Number.isSafeInteger(Number(row.count))) throw new Error();
          counts.set(name, Number(row.count));
        }
        if (counts.get('tenants') !== ids.length) throw new Error();
        await checkCorrectionOrder(tx);

        await tx.execute(sql`set local role svdt_app`);
        await tx.execute(sql`set local search_path to svdt`);
        const totals = inventoryRollup();
        const byTenant: Tables[] = [];
        for (const id of ids) {
          await tx.execute(sql`select set_config('svdt.tenant_id', ${id}, true)`);
          const { tables } = await readTenantTables(tx, id);
          totals.add(id, tables);
          if (detail) byTenant.push(tables);
        }
        const tables = totals.finish();
        if (inventoryTables.some((name) => tables[name].count !== counts.get(name)))
          throw new Error();
        if (detail) return { format: 'svdt-database-detail-v1' as const, tables, byTenant };
        return { format: 'svdt-database-v1' as const, tables };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  } catch {
    throw new Error('Database inventory unavailable');
  }
}
