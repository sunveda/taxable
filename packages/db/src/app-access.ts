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
  // Give pg_get_expr a stable namespace so the tenant helper is always qualified.
  // Inventory sets its application search path after these metadata checks.
  await tx.execute(sql`set local search_path to pg_catalog`);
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
    ), helpers(signature, language_name, volatility, result_type) as (values
      ('svdt.current_tenant()'::regprocedure, 'sql', 's', 'uuid'),
      ('svdt.authenticate(text)'::regprocedure, 'sql', 's', 'TABLE(key_id uuid, tenant_id uuid, key_name text)'),
      ('svdt.purge_user(uuid)'::regprocedure, 'plpgsql', 'v', 'boolean')
    ), policies as (
      select rel, mode,
        case when rel = 'svdt.tenants'::regclass then '(id = svdt.current_tenant())'
             else '(tenant_id = svdt.current_tenant())' end as predicate
      from expected
    )
    select current_user = 'svdt_app'
      and pg_catalog.has_schema_privilege('svdt', 'USAGE')
      and not pg_catalog.has_schema_privilege('svdt', 'CREATE')
      -- Check the actual counter owned by the correction column, without
      -- reading its state or advancing it as the application role.
      and exists (
        select 1 from pg_class
        where oid = pg_get_serial_sequence('svdt.overrides', 'seq')::regclass
          and relkind = 'S' and relpersistence = 'p'
      )
      -- Check the three migration grants without calling any helper. In
      -- particular, PUBLIC access must not mask a missing application grant.
      and (
        select count(*) = 3 and bool_and((
          f.prokind = 'f' and l.lanname = h.language_name
          and f.provolatile::text = h.volatility
          and pg_get_function_result(f.oid) = h.result_type
          and has_function_privilege(f.oid, 'EXECUTE')
          and not has_function_privilege(f.oid, 'EXECUTE WITH GRANT OPTION')
          and not exists (
            select 1 from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner)))
            where grantee not in (f.proowner, 'svdt_app'::regrole)
          )
          and case when h.signature = 'svdt.current_tenant()'::regprocedure then
            not f.prosecdef and f.proconfig is null
            and btrim(f.prosrc) = $$SELECT nullif(current_setting('svdt.tenant_id', true), '')::uuid$$
          else
            f.prosecdef and f.proconfig = array['search_path=svdt']
          end
        ) is true)
        from helpers h join pg_proc f on f.oid = h.signature
        join pg_language l on l.oid = f.prolang
      )
      and bool_and((
        -- An unlogged staging copy can match every row and grant but lose
        -- its contents on crash recovery. Include both owner-only tables.
        exists (
          select 1 from pg_class
          where oid = rel and relkind = 'r' and relpersistence = 'p'
        )
        and (mode = 'none' or pg_catalog.row_security_active(rel))
        -- An extra permissive policy can widen access even when every
        -- tenant-filtered row count still matches. Check empty tables too.
        and case when mode = 'none' then
          rel <> 'svdt.api_keys'::regclass or (
            pg_catalog.row_security_active(rel)
            and not exists (select 1 from pg_policy where polrelid = rel)
          )
        else (
          select count(*) = 1 and bool_and(
            polpermissive and polcmd = '*' and polroles = array[0::oid]
            and pg_get_expr(polqual, polrelid) is not distinct from predicate
            and case when rel = 'svdt.tenants'::regclass then polwithcheck is null
                     else pg_get_expr(polwithcheck, polrelid) is not distinct from predicate end
          )
          from pg_policy where polrelid = rel
        ) end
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
    from policies
  `)) as unknown as { rows: { ready: boolean }[] };
  if (result.rows[0]?.ready !== true) throw new Error('Application access unavailable');
}
