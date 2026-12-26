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

it.each(['saved_calculations', 'overrides', 'api_keys', 'schema_migrations'])(
  'requires permanent storage for svdt.%s before accepting traffic',
  async (table) => {
    await db.exec(`ALTER TABLE svdt.${table} SET UNLOGGED`);
    try {
      expect(await databaseReadiness(db)).toEqual({ ready: false, reason: 'tenant_access' });
    } finally {
      await db.exec(`ALTER TABLE svdt.${table} SET LOGGED`);
    }
    expect(await databaseReadiness(db)).toEqual({ ready: true });
  },
);

it('requires the correction counter without relying on its name', async () => {
  await db.exec('ALTER SEQUENCE svdt.overrides_seq_seq RENAME TO restored_counter');
  try {
    expect(await databaseReadiness(db)).toEqual({ ready: true });
  } finally {
    await db.exec('ALTER SEQUENCE svdt.restored_counter RENAME TO overrides_seq_seq');
  }
  await db.exec('ALTER TABLE svdt.overrides ALTER COLUMN seq DROP IDENTITY');
  try {
    expect(await databaseReadiness(db)).toEqual({ ready: false, reason: 'tenant_access' });
  } finally {
    await db.exec('ALTER TABLE svdt.overrides ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY');
  }
  expect(await databaseReadiness(db)).toEqual({ ready: true });
});

it('accepts a renamed tenant policy with the original behavior', async () => {
  await db.exec('alter policy tenant_isolation on svdt.users rename to restored');
  try {
    expect(await databaseReadiness(db)).toEqual({ ready: true });
  } finally {
    await db.exec('alter policy restored on svdt.users rename to tenant_isolation');
  }
});

it.each([
  [
    'drop policy tenant_isolation on svdt.accounts; create policy only_read on svdt.accounts for select using (tenant_id = svdt.current_tenant())',
    'drop policy only_read on svdt.accounts; create policy tenant_isolation on svdt.accounts using (tenant_id = svdt.current_tenant()) with check (tenant_id = svdt.current_tenant())',
  ],
  [
    'drop policy tenant_isolation on svdt.tenants; create policy deny on svdt.tenants as restrictive using (id = svdt.current_tenant())',
    'drop policy deny on svdt.tenants; create policy tenant_isolation on svdt.tenants using (id = svdt.current_tenant())',
  ],
  [
    'drop policy tenant_isolation on svdt.price_snapshots',
    'create policy tenant_isolation on svdt.price_snapshots using (tenant_id = svdt.current_tenant()) with check (tenant_id = svdt.current_tenant())',
  ],
  [
    'alter policy tenant_isolation on svdt.tenants using (true)',
    'alter policy tenant_isolation on svdt.tenants using (id = svdt.current_tenant())',
  ],
  [
    'alter policy tenant_isolation on svdt.events with check (true)',
    'alter policy tenant_isolation on svdt.events with check (tenant_id = svdt.current_tenant())',
  ],
  [
    'alter policy tenant_isolation on svdt.users to current_user',
    'alter policy tenant_isolation on svdt.users to public',
  ],
  [
    'create policy extra on svdt.accounts for select using (true)',
    'drop policy extra on svdt.accounts',
  ],
  [
    'alter table svdt.api_keys disable row level security',
    'alter table svdt.api_keys enable row level security',
  ],
  ['create policy extra on svdt.api_keys using (true)', 'drop policy extra on svdt.api_keys'],
  [
    'revoke execute on function svdt.authenticate(text) from svdt_app',
    'grant execute on function svdt.authenticate(text) to svdt_app',
  ],
  [
    'revoke execute on function svdt.purge_user(uuid) from svdt_app',
    'grant execute on function svdt.purge_user(uuid) to svdt_app',
  ],
  [
    'grant execute on function svdt.current_tenant() to public',
    'revoke execute on function svdt.current_tenant() from public',
  ],
  [
    'grant execute on function svdt.purge_user(uuid) to public',
    'revoke execute on function svdt.purge_user(uuid) from public',
  ],
  [
    'create role restored_reader; grant execute on function svdt.authenticate(text) to restored_reader',
    'revoke execute on function svdt.authenticate(text) from restored_reader; drop role restored_reader',
  ],
  [
    'grant execute on function svdt.authenticate(text) to svdt_app with grant option',
    'revoke grant option for execute on function svdt.authenticate(text) from svdt_app',
  ],
  [
    'alter function svdt.authenticate(text) security invoker',
    'alter function svdt.authenticate(text) security definer',
  ],
  [
    'alter function svdt.purge_user(uuid) reset search_path',
    'alter function svdt.purge_user(uuid) set search_path = svdt',
  ],
  [
    'alter function svdt.authenticate(text) set search_path = public, svdt',
    'alter function svdt.authenticate(text) set search_path = svdt',
  ],
  [
    'alter function svdt.purge_user(uuid) rename to absent',
    'alter function svdt.absent(uuid) rename to purge_user',
  ],
  [
    'revoke execute on function svdt.current_tenant() from svdt_app',
    'grant execute on function svdt.current_tenant() to svdt_app',
  ],
  [
    'alter function svdt.current_tenant() security definer',
    'alter function svdt.current_tenant() security invoker',
  ],
  [
    'create or replace function svdt.current_tenant() returns uuid language sql stable as $$ select null::uuid $$',
    "create or replace function svdt.current_tenant() returns uuid language sql stable as $$ SELECT nullif(current_setting('svdt.tenant_id', true), '')::uuid $$",
  ],
  [
    'alter table svdt.events disable row level security',
    'alter table svdt.events enable row level security',
  ],
  [
    'revoke select on svdt.import_write_counts from svdt_app',
    'grant select on svdt.import_write_counts to svdt_app',
  ],
  [
    'revoke insert on svdt.import_write_counts from svdt_app',
    'grant insert on svdt.import_write_counts to svdt_app',
  ],
  ['revoke update on svdt.events from svdt_app', 'grant update on svdt.events to svdt_app'],
  [
    'grant update (content) on svdt.raw_blobs to svdt_app',
    'revoke update (content) on svdt.raw_blobs from svdt_app',
  ],
  ['grant insert on svdt.tenants to svdt_app', 'revoke insert on svdt.tenants from svdt_app'],
  ['grant delete on svdt.users to public', 'revoke delete on svdt.users from public'],
  ['grant truncate on svdt.accounts to svdt_app', 'revoke truncate on svdt.accounts from svdt_app'],
  [
    'grant select (id) on svdt.api_keys to svdt_app',
    'revoke select (id) on svdt.api_keys from svdt_app',
  ],
  [
    'grant insert on svdt.schema_migrations to svdt_app',
    'revoke insert on svdt.schema_migrations from svdt_app',
  ],
  ['grant create on schema svdt to svdt_app', 'revoke create on schema svdt from svdt_app'],
  [
    'grant select on svdt.events to svdt_app with grant option',
    'revoke grant option for select on svdt.events from svdt_app',
  ],
  [
    'grant references (id) on svdt.users to svdt_app',
    'revoke references (id) on svdt.users from svdt_app',
  ],
  ['grant trigger on svdt.imports to svdt_app', 'revoke trigger on svdt.imports from svdt_app'],
])('refuses broken tenant access after %s', async (change, restore) => {
  await db.exec(change);
  try {
    expect(await databaseReadiness(db)).toEqual({ ready: false, reason: 'tenant_access' });
  } finally {
    await db.exec(restore);
  }
  expect(await databaseReadiness(db)).toEqual({ ready: true });
});
