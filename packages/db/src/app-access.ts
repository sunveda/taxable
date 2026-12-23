import { getTableName, sql } from 'drizzle-orm';
import type { Tx } from './client';
import * as schema from './schema';

// Mirror the grants in migrations/*.sql. Every new mapped table needs an
// explicit decision, even if there are no rows in the database yet.
const access = {
  tenants: 'read',
  users: 'edit',
  accounts: 'edit',
  rawBlobs: 'append',
  imports: 'append',
  importWriteCounts: 'append',
  events: 'edit',
  overrides: 'append',
  brokerStatements: 'append',
  priceSnapshots: 'append',
  openingBalances: 'append',
  savedCalculations: 'append',
} as const satisfies Record<keyof typeof schema, 'read' | 'append' | 'edit'>;

/** Check effective privileges after SET LOCAL ROLE. Never issue a trial write. */
export async function checkAppAccess(tx: Tx) {
  const tables = (Object.keys(access) as (keyof typeof access)[]).map(
    (key) => sql`(${'svdt.' + getTableName(schema[key])}::regclass, ${access[key]}::text)`,
  );
  // For required access, insist on the whole table. For forbidden access,
  // even a grant on a single column (including through PUBLIC) is too broad.
  const result = (await tx.execute(sql`
    with expected(rel, mode) as (values
      ${sql.join(tables, sql`, `)},
      ('svdt.api_keys'::regclass, 'none'),
      ('svdt.schema_migrations'::regclass, 'none')
    )
    select current_user = 'svdt_app'
      and pg_catalog.has_schema_privilege('svdt', 'USAGE')
      and not pg_catalog.has_schema_privilege('svdt', 'CREATE')
      and bool_and((
        (mode = 'none' or pg_catalog.row_security_active(rel))
        and case when mode = 'none' then not pg_catalog.has_any_column_privilege(rel, 'SELECT')
                 else pg_catalog.has_table_privilege(rel, 'SELECT') end
        and case when mode in ('append', 'edit') then pg_catalog.has_table_privilege(rel, 'INSERT')
                 else not pg_catalog.has_any_column_privilege(rel, 'INSERT') end
        and case when mode = 'edit' then pg_catalog.has_table_privilege(rel, 'UPDATE')
                 else not pg_catalog.has_any_column_privilege(rel, 'UPDATE') end
        and not pg_catalog.has_table_privilege(rel, 'DELETE, TRUNCATE, TRIGGER')
        and not pg_catalog.has_any_column_privilege(rel,
          'REFERENCES, SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION, UPDATE WITH GRANT OPTION')
      ) is true) as ready
    from expected
  `)) as unknown as { rows: { ready: boolean }[] };
  if (result.rows[0]?.ready !== true) throw new Error('Application access unavailable');
}
