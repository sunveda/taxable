import { readdir } from 'node:fs/promises';
import { getTableName, sql } from 'drizzle-orm';
import type { Database } from './client';
import * as schema from './schema';

export type DatabaseReadiness =
  | { ready: true }
  | {
      ready: false;
      reason: 'migration_bundle' | 'pending_migrations' | 'tenant_access' | 'database';
    };

/**
 * A private deployment probe. Never run migrations, create a tenant, read ledger rows or
 * return driver exceptions. Check migration metadata as the owner and grants as the app.
 */
export async function databaseReadiness(
  database: Database,
  dir: URL = new URL('../migrations/', import.meta.url),
): Promise<DatabaseReadiness> {
  let required: string[];
  try {
    required = (await readdir(dir))
      .filter((name) => name.endsWith('.sql'))
      .map((name) => name.slice(0, -4));
  } catch {
    return { ready: false, reason: 'migration_bundle' };
  }
  if (!required.length) return { ready: false, reason: 'migration_bundle' };

  let checkingRole = false;
  try {
    return await database.db.transaction(async (tx): Promise<DatabaseReadiness> => {
      await tx.execute(sql`set transaction read only`);
      const versions = (await tx.execute(
        sql`select version from svdt.schema_migrations`,
      )) as unknown as {
        rows: { version: string }[];
      };
      const applied = new Set(versions.rows.map(({ version }) => version));
      if (!required.every((version) => applied.has(version))) {
        return { ready: false, reason: 'pending_migrations' };
      }
      checkingRole = true;
      await tx.execute(sql`set local role svdt_app`);
      const checks = Object.values(schema).map((table) => {
        const name = 'svdt.' + getTableName(table);
        return sql`(pg_catalog.row_security_active(${name}::regclass)
          and pg_catalog.has_table_privilege(${name}::regclass, 'SELECT'))`;
      });
      const result = (await tx.execute(sql`
        select current_user = 'svdt_app'
          and pg_catalog.has_schema_privilege('svdt', 'USAGE')
          and ${sql.join(checks, sql` and `)} as ready
      `)) as unknown as { rows: { ready: boolean }[] };
      return result.rows[0]?.ready === true
        ? { ready: true }
        : { ready: false, reason: 'tenant_access' };
    });
  } catch {
    return { ready: false, reason: checkingRole ? 'tenant_access' : 'database' };
  }
}
