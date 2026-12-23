import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDatabase,
  createTenant,
  createUser,
  databaseInventory,
  migrate,
  schema,
  withTenant,
} from '@svdt/db';
import { expect, it, vi } from 'vitest';
import { operatorAction, runOperatorAction } from '../src/operator';
import {
  compareDatabaseInventories,
  compareTenantInventories,
} from '../src/verification-comparison';

const missing = 'aaaaaaaa-0000-4000-8000-000000000000';
const command = (tenantIds: string[]) => ({ svdt: 'database-inventory', tenantIds });

it('requires a private operator request with an explicit, unique roster', () => {
  const valid = command([missing]);
  expect(operatorAction({ ...valid, requestContext: {} })).toBeNull();
  expect(operatorAction({ requestContext: {}, body: JSON.stringify(valid) })).toBeNull();
  for (const invalid of [
    { svdt: valid.svdt },
    command([]),
    command([missing, 'bad']),
    command([missing, missing.toUpperCase()]),
    { ...valid, tenantId: missing },
  ]) {
    expect(() => operatorAction(invalid)).toThrow('Invalid operator action');
  }
});

it('reconciles the whole database with every tenant and fails on hidden rows', async () => {
  const db = await createDatabase();
  const dir = mkdtempSync(join(tmpdir(), 'svdt database '));
  try {
    await migrate(db);
    const [direct] = await db.db.select({ id: schema.tenants.id }).from(schema.tenants);
    const a = await createTenant(db, 'alpha', 'private firm');
    const b = await createTenant(db, 'beta', 'second private firm');
    const ids = [a, b, direct!.id];
    const bootstrap = vi.fn(async () => ({}));
    const execute = vi.spyOn(db, 'exec');
    const capture = (ids: string[]) =>
      runOperatorAction(
        operatorAction(command(ids))!,
        db,
        new URL('../../../packages/db/migrations/', import.meta.url),
        bootstrap,
      );
    const empty = await capture(ids);
    expect(() => compareDatabaseInventories(empty, empty)).toThrow('at least one user');
    await withTenant(db, a, (tx) => createUser(tx, a, 'private-one'));
    await withTenant(db, b, (tx) => createUser(tx, b, 'private-two'));
    for (const wrong of [[a, b], [a, b, missing], [...ids, missing], [a, a, b], []]) {
      await expect(databaseInventory(db, wrong)).rejects.toThrow('Database inventory unavailable');
    }
    const before = await databaseInventory(db, ids);
    expect(before).toMatchObject({
      format: 'svdt-database-v1',
      tables: { tenants: { count: 3 }, users: { count: 2 } },
    });
    expect(Object.keys(before.tables).sort()).toEqual(Object.keys(schema).sort());
    expect(JSON.stringify(before)).not.toMatch(/private|alpha|beta/);
    for (const id of ids) expect(JSON.stringify(before)).not.toContain(id);
    const again = await capture(ids.map((s) => s.toUpperCase()).reverse());
    expect(again).toEqual(before);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(() => compareTenantInventories(before, again)).toThrow();
    expect(() =>
      compareDatabaseInventories(before, {
        ...before,
        tables: { ...before.tables, users: undefined },
      }),
    ).toThrow(/complete/);
    expect(() => compareDatabaseInventories({ ...before, extra: true }, before)).toThrow(
      /complete/,
    );
    await db.exec(
      "UPDATE svdt.users SET external_ref='private-edited' WHERE external_ref='private-two'",
    );
    const changed = await capture(ids);
    const result = compareDatabaseInventories(before, changed);
    expect(result.match).toBe(false);
    expect(result.tables.users).toEqual({ before: 2, after: 2, match: false });
    expect(Object.values(result.tables).filter((g) => !g.match)).toHaveLength(1);
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    writeFileSync(join(dir, 'original.json'), JSON.stringify(before));
    const compare = (data: unknown, file = 'restored.json') => {
      writeFileSync(join(dir, 'restored.json'), JSON.stringify(data));
      return spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, 'compare-databases', 'original.json', file],
        {
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: dir },
        },
      );
    };
    expect(compare(again).status).toBe(0);
    const failure = compare(changed);
    expect(failure.status).toBe(2);
    expect(JSON.parse(failure.stdout)).toEqual(result);
    expect(failure.stdout).not.toMatch(/private|[0-9a-f]{64}/);
    expect(compare(again, 'original.json')).toMatchObject({ status: 1, stdout: '' });
    expect(compare({})).toMatchObject({ status: 1, stdout: '' });
    await db.exec(
      "CREATE POLICY hide_rows ON svdt.users AS RESTRICTIVE FOR SELECT TO svdt_app USING (external_ref <> 'private-edited')",
    );
    await expect(capture(ids)).rejects.toThrow('Database inventory unavailable');
    await db.exec(
      'DROP POLICY hide_rows ON svdt.users; ALTER TABLE svdt.users DISABLE ROW LEVEL SECURITY',
    );
    await expect(capture(ids)).rejects.toThrow('Database inventory unavailable');
  } finally {
    await db.close();
    rmSync(dir, { force: true, recursive: true });
  }
}, 30000);

it('keeps private roster errors out of command output and refuses local fallback', () => {
  const cli = fileURLToPath(new URL('../src/tenant-inventory-cli.ts', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'svdt-operators-'));
  try {
    for (const input of [
      JSON.stringify(command([missing])),
      JSON.stringify(command([missing, missing])),
      'private-invalid',
    ]) {
      writeFileSync(join(dir, 'private.json'), input);
      const run = spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, '--database', 'private.json'],
        {
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: dir, DATABASE_URL: '', POSTGRES_URL: '' },
        },
      );
      expect(run).toMatchObject({
        status: 1,
        stdout: '',
        stderr: expect.stringMatching(/^Tenant inventory unavailable\./),
      });
      expect(run.stderr).not.toMatch(/private|aaaaaaaa/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 15000);
