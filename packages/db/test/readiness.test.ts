import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDatabase, databaseReadiness, migrate, type Database } from '../src';

let db: Database;
beforeAll(async () => {
  db = await createDatabase();
  await migrate(db);
}, 30000);
afterAll(async () => db.close());

it('validates the whole application schema without keeping the app role', async () => {
  expect(await databaseReadiness(db)).toEqual({ ready: true });
  const result = await db.db.execute(sql`select current_user = 'svdt_app' as app`);
  expect(result).toMatchObject({ rows: [{ app: false }] });
});

it('does not initialize an empty database or leak driver details', async () => {
  const blank = await createDatabase();
  try {
    expect(await databaseReadiness(blank)).toEqual({ ready: false, reason: 'database' });
    const result = await blank.db.execute(sql`select to_regnamespace('svdt') as schema`);
    expect(result).toMatchObject({ rows: [{ schema: null }] });
  } finally {
    await blank.close();
  }
}, 30000);

it('rejects absent and empty migration bundles', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'svdt-check-'));
  try {
    for (const path of [empty, join(empty, 'missing')]) {
      expect(await databaseReadiness(db, pathToFileURL(path))).toEqual({
        ready: false,
        reason: 'migration_bundle',
      });
    }
  } finally {
    await rm(empty, { recursive: true, force: true });
  }
});

it('reports a missing earlier version even when later migrations are recorded', async () => {
  await db.exec("delete from svdt.schema_migrations where version = '0003_broker_statements'");
  try {
    for (let i = 0; i < 2; i++)
      expect(await databaseReadiness(db)).toEqual({ ready: false, reason: 'pending_migrations' });
  } finally {
    await db.exec("insert into svdt.schema_migrations(version) values ('0003_broker_statements')");
  }
});

it.each([
  [
    'alter table svdt.events disable row level security',
    'alter table svdt.events enable row level security',
  ],
  [
    'revoke select on svdt.import_write_counts from svdt_app',
    'grant select on svdt.import_write_counts to svdt_app',
  ],
])('refuses broken tenant access after %s', async (change, restore) => {
  await db.exec(change);
  try {
    expect(await databaseReadiness(db)).toEqual({ ready: false, reason: 'tenant_access' });
  } finally {
    await db.exec(restore);
  }
  expect(await databaseReadiness(db)).toEqual({ ready: true });
});
