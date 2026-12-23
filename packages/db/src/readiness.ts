import { readdir } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { Database } from './client';
import { checkAppAccess } from './app-access';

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
      await checkAppAccess(tx);
      return { ready: true };
    });
  } catch {
    return { ready: false, reason: checkingRole ? 'tenant_access' : 'database' };
  }
}
