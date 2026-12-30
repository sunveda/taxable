import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { getTableColumns, getTableName, is, SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { checkAppAccess } from './app-access';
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
  // Deparse built-ins in a fixed namespace. Never execute a restored default.
  await tx.execute(sql`set local search_path to pg_catalog`);
  const dialect = new PgDialect();
  const expected = new Set<string>();
  for (const name of inventoryTables) {
    const table = schema[name];
    for (const column of Object.values(getTableColumns(table))) {
      let defaultSql: string | null = null;
      const generated = column.generated;
      if (generated && (generated.type !== 'always' || generated.mode !== 'stored'))
        throw new Error();
      if (generated || (column.hasDefault && !column.generatedIdentity)) {
        // The current migrations only use parameter-free SQL expressions.
        const expression = generated ? generated.as : column.default;
        if (!is(expression, SQL)) throw new Error();
        const query = dialect.sqlToQuery(expression);
        if (query.params.length) throw new Error();
        defaultSql = query.sql;
      }
      expected.add(
        JSON.stringify([
          getTableName(table),
          column.name,
          column.getSQLType(),
          column.notNull,
          column.generatedIdentity ? 'a' : '',
          generated ? 's' : '',
          defaultSql,
        ]),
      );
    }
  }
  // pg_catalog includes relations hidden by grants. Preserve even zero-column
  // tables and reject new storage layouts until their coverage is reviewed.
  const result = (await tx.execute(sql`
    select c.relname as relation, c.relkind as kind, a.attname as field,
           pg_catalog.format_type(a.atttypid, a.atttypmod) as datatype,
           a.attnotnull as required, a.attidentity as identity, a.attgenerated as generated,
           pg_catalog.pg_get_expr(d.adbin, d.adrelid) as default_sql
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    left join pg_catalog.pg_attribute a
      on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_catalog.pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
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
      default_sql: string | null;
    }[];
  };
  for (const row of result.rows) {
    if (row.kind !== 'r') throw new Error();
    if (row.relation === 'schema_migrations' || row.relation === 'api_keys') continue;
    if (
      !expected.delete(
        JSON.stringify([
          row.relation,
          row.field,
          row.datatype,
          row.required,
          row.identity,
          row.generated,
          row.default_sql,
        ]),
      )
    )
      throw new Error();
  }
  if (expected.size) throw new Error();
}

// Match the deparsed expressions from migrations 0003–0006 and 0010–0011. Unlike
// names, both the relation and the bounds matter for the next write.
async function checkInventoryValueChecks(tx: Tx) {
  const digest = "(id ~ '^[0-9a-f]{64}$'::text)";
  const checks: Partial<Record<Table, string[]>> = {
    brokerStatements: ['((line_count >= 1) AND (line_count <= 1000))'],
    priceSnapshots: [
      digest,
      '((jsonb_array_length(quotes) >= 1) AND (jsonb_array_length(quotes) <= 10000))',
    ],
    openingBalances: [
      digest,
      "(currency = ANY (ARRAY['USD'::text, 'JPY'::text]))",
      '((jsonb_array_length(positions) >= 1) AND (jsonb_array_length(positions) <= 1000))',
    ],
    savedCalculations: [digest, "(jurisdiction = ANY (ARRAY['us'::text, 'jp'::text]))"],
    importWriteCounts: [
      '(upserted >= 0)',
      '(conflict_count >= 0)',
      '(skipped_withdrawal_pairs >= 0)',
      '(superseded_withdrawal_fees >= 0)',
    ],
  };
  const expected = new Set<string>();
  for (const table of inventoryTables)
    for (const expression of checks[table] ?? [])
      expected.add(JSON.stringify([getTableName(schema[table]), expression]));

  const result = (await tx.execute(sql`
    select c.relname as relation, pg_get_expr(k.conbin, k.conrelid) as expression,
           k.convalidated and not k.connoinherit
             and coalesce((to_jsonb(k)->>'conenforced')::boolean, true) as ready
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class c on c.oid = k.conrelid
    where c.relnamespace = 'svdt'::regnamespace and k.contype = 'c'
      and c.relname not in ('schema_migrations', 'api_keys')
  `)) as unknown as { rows: { relation: string; expression: string; ready: boolean }[] };
  for (const row of result.rows) {
    if (row.ready !== true || !expected.delete(JSON.stringify([row.relation, row.expression])))
      throw new Error();
  }
  if (expected.size) throw new Error();
}

// A data-only restore may omit post-data constraints. Compare logical keys from
// the migrations, not generated names or database-local object identifiers.
async function checkInventoryKeys(tx: Tx) {
  const primary: Record<Table, string[]> = {
    tenants: ['id'],
    users: ['tenant_id', 'id'],
    accounts: ['tenant_id', 'user_id', 'name'],
    rawBlobs: ['tenant_id', 'sha256'],
    imports: ['tenant_id', 'id'],
    importWriteCounts: ['tenant_id', 'import_id'],
    events: ['tenant_id', 'user_id', 'id'],
    overrides: ['tenant_id', 'user_id', 'id'],
    brokerStatements: ['tenant_id', 'user_id', 'id'],
    priceSnapshots: ['tenant_id', 'user_id', 'id'],
    openingBalances: ['tenant_id', 'user_id', 'id'],
    savedCalculations: ['tenant_id', 'user_id', 'id'],
  };
  const tableName = (name: Table) => getTableName(schema[name]);
  const expected = new Set<string>();
  const foreign = (name: Table, fields: string[], target: Table, cascade = false) => {
    expected.add(
      JSON.stringify([
        tableName(name),
        'f',
        fields,
        tableName(target),
        primary[target],
        cascade ? 'c' : 'a',
      ]),
    );
  };
  for (const name of inventoryTables)
    expected.add(JSON.stringify([tableName(name), 'p', primary[name]]));
  expected.add(JSON.stringify(['tenants', 'u', ['slug']]));
  expected.add(JSON.stringify(['users', 'u', ['tenant_id', 'external_ref']]));
  expected.add(
    JSON.stringify([
      'broker_statements',
      'u',
      ['tenant_id', 'user_id', 'account_name', 'tax_year', 'sha256'],
    ]),
  );
  foreign('users', ['tenant_id'], 'tenants');
  foreign('rawBlobs', ['tenant_id'], 'tenants');
  foreign('imports', ['tenant_id', 'user_id', 'account_name'], 'accounts');
  foreign('imports', ['tenant_id', 'sha256'], 'rawBlobs');
  foreign('events', ['tenant_id', 'import_id'], 'imports');
  foreign('importWriteCounts', ['tenant_id', 'import_id'], 'imports', true);
  for (const name of ['accounts', 'events', 'overrides'] as const)
    foreign(name, ['tenant_id', 'user_id'], 'users');
  for (const name of [
    'brokerStatements',
    'priceSnapshots',
    'openingBalances',
    'savedCalculations',
  ] as const)
    foreign(name, ['tenant_id', 'user_id'], 'users', true);

  // PostgreSQL 18 added conenforced. Read it through JSON to support 15–17.
  // A foreign key also needs both child checks and both parent actions enabled.
  const result = (await tx.execute(sql`
    select src.relname as relation, k.contype as kind,
      array(select a.attname::text from unnest(k.conkey) with ordinality as col(num, pos)
            join pg_catalog.pg_attribute a on a.attrelid = src.oid and a.attnum = col.num
            order by col.pos) as fields,
      dst.relname as target, k.confdeltype as deletion,
      array(select a.attname::text from unnest(k.confkey) with ordinality as col(num, pos)
            join pg_catalog.pg_attribute a on a.attrelid = dst.oid and a.attnum = col.num
            order by col.pos) as referenced,
      k.convalidated and not k.condeferrable
        and coalesce((to_jsonb(k)->>'conenforced')::boolean, true)
        and idx.indisvalid and idx.indisready and idx.indislive and idx.indisunique
        and idx.indimmediate and not idx.indnullsnotdistinct
        and case when k.contype = 'f' then
          dst.relnamespace = src.relnamespace and k.confupdtype = 'a' and k.confmatchtype = 's'
          and (select count(*) = 4 and bool_and(t.tgenabled in ('O','A'))
               from pg_catalog.pg_trigger t where t.tgconstraint = k.oid and t.tgisinternal)
        else true end
        and not exists (
          select 1 from pg_catalog.pg_index extra
          where extra.indrelid = src.oid and (extra.indisunique or extra.indisexclusion)
            and not exists (select 1 from pg_catalog.pg_constraint owner
                            where owner.conrelid = src.oid and owner.contype in ('p','u')
                              and owner.conindid = extra.indexrelid)
        ) as ready
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class src on src.oid = k.conrelid
    left join pg_catalog.pg_class dst on dst.oid = k.confrelid
    left join pg_catalog.pg_index idx on idx.indexrelid = k.conindid
    where src.relnamespace = 'svdt'::regnamespace and src.relname not in ('schema_migrations','api_keys')
      and k.contype in ('p','u','f')
  `)) as unknown as {
    rows: {
      relation: string;
      kind: string;
      fields: string[];
      target: string | null;
      deletion: string;
      referenced: string[];
      ready: boolean;
    }[];
  };
  for (const row of result.rows) {
    const key: unknown[] = [row.relation, row.kind, row.fields];
    if (row.kind === 'f') key.push(row.target, row.referenced, row.deletion);
    if (row.ready !== true || !expected.delete(JSON.stringify(key))) throw new Error();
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

// Inventory is stricter than readiness. A newer, unknown version on either
// side could change writes even when all mapped rows and keys still agree.
async function checkMigrationHistory(tx: Tx, versions: string[]) {
  const expected = new Set(versions);
  const result = (await tx.execute(sql`
    select version from svdt.schema_migrations
  `)) as unknown as { rows: { version: string }[] };
  for (const { version } of result.rows) {
    if (!expected.delete(version)) throw new Error();
  }
  if (expected.size) throw new Error();
}

/** Verify the entire roster in one snapshot, including tenants without users.
 * The owner checks layout, order and counts. Compute content digests as the restricted app role.
 */
export async function databaseInventory(
  database: Database,
  expectedIds: readonly string[],
  detail = false,
  migrations: URL = new URL('../migrations/', import.meta.url),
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
    const scripts = (await readdir(migrations, { withFileTypes: true })).filter((file) =>
      file.name.endsWith('.sql'),
    );
    if (!scripts.length || scripts.some((file) => !file.isFile())) throw new Error();
    const versions = scripts.map((file) => file.name.slice(0, -4));
    return await database.db.transaction(
      async (tx) => {
        await checkInventoryLayout(tx);
        await checkMigrationHistory(tx, versions);
        await checkInventoryKeys(tx);
        await checkInventoryValueChecks(tx);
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
        await checkAppAccess(tx);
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
