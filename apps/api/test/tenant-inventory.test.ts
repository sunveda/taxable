import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDatabase,
  createTenant,
  createUser,
  migrate,
  saveImport,
  schema,
  withTenant,
} from '@svdt/db';
import { expect, it, vi } from 'vitest';
import { operatorAction, runOperatorAction } from '../src/operator';
import { compareTenantInventories } from '../src/verification-comparison';

it('compares all tenant data including superseded events and users with no ledger', async () => {
  const db = await createDatabase();
  const dir = mkdtempSync(join(tmpdir(), 'svdt-inventory-'));
  const bootstrap = vi.fn(async () => ({}));
  const capture = (tenantId: string) =>
    runOperatorAction(
      operatorAction({ svdt: 'tenant-inventory', tenantId })!,
      db,
      new URL('../../../packages/db/migrations/', import.meta.url),
      bootstrap,
    );
  try {
    const absent = '00000000-0000-4000-8000-000000000000';
    await expect(capture(absent)).rejects.toThrow('Tenant inventory unavailable');
    await migrate(db);
    await expect(capture(absent)).rejects.toThrow('Tenant inventory unavailable');
    const tenant = await createTenant(db, 'alpha', 'Private firm');
    const other = await createTenant(db, 'beta', 'Other firm');
    const exec = vi.spyOn(db, 'exec');
    const empty = await capture(tenant);
    expect(() => compareTenantInventories(empty, empty)).toThrow(/at least one user/);
    await withTenant(db, tenant, async (tx) => {
      const user = (await createUser(tx, tenant, 'private-client'))!;
      await saveImport(tx, {
        tenantId: tenant,
        userId: user.id,
        accountName: 'private-wallet',
        filename: 'private.csv',
        content: new TextEncoder().encode('private-original'),
        encoding: 'utf-8',
        importerId: 'test.v1',
        stats: {},
        warnings: [],
        events: [
          {
            id: 'private-event',
            kind: 'fee',
            timestamp: '2026-01-01T00:00:00Z',
            accountId: 'private-wallet',
            fee: { asset: 'ETH', quantity: '0.01' },
          },
        ],
      });
    });
    expect(exec).not.toHaveBeenCalled();
    await db.exec('UPDATE svdt.events SET superseded_by_import_id = import_id');
    const before = await capture(tenant);
    expect(before).toMatchObject({
      format: 'svdt-tenant-v1',
      tables: {
        users: { count: 1 },
        events: { count: 1 },
        accounts: { count: 1 },
        rawBlobs: { count: 1 },
        importWriteCounts: { count: 1 },
      },
    });
    if (!('tables' in before)) throw new Error('Missing inventory');
    expect(Object.keys(before.tables as object).sort()).toEqual(Object.keys(schema).sort());
    expect(JSON.stringify(before)).not.toMatch(/private|alpha|\.csv/i);
    expect(JSON.stringify(before)).not.toContain(tenant);
    await withTenant(db, other, (tx) => createUser(tx, other, 'unrelated'));
    await db.exec("SET TIME ZONE 'Asia/Tokyo'");
    const same = await capture(tenant);
    expect(same).toEqual(before);
    expect(compareTenantInventories(before, same).match).toBe(true);
    expect(compareTenantInventories(before, await capture(other)).tables.tenants?.match).toBe(
      false,
    );
    await db.exec(`UPDATE svdt.events SET payload = payload || '{"id":"changed"}'::jsonb;
      UPDATE svdt.import_write_counts SET upserted = 2;
      UPDATE svdt.raw_blobs SET content = decode('0001','hex');`);
    await withTenant(db, tenant, (tx) => createUser(tx, tenant, 'no-ledger'));
    const changed = await capture(tenant);
    expect(compareTenantInventories(before, changed)).toMatchObject({
      match: false,
      tables: {
        users: { before: 1, after: 2, match: false },
        events: { before: 1, after: 1, match: false },
        rawBlobs: { match: false },
        importWriteCounts: { match: false },
        imports: { match: true },
      },
    });
    const first = join(dir, 'before.json');
    const second = join(dir, 'after.json');
    writeFileSync(first, JSON.stringify(before));
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    const run = (data: unknown) => {
      writeFileSync(second, JSON.stringify(data));
      return spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, 'compare-tenants', first, second],
        { encoding: 'utf8' },
      );
    };
    expect(run(same).status).toBe(0);
    const mismatch = run(changed);
    expect(mismatch.status).toBe(2);
    expect(mismatch.stdout).not.toMatch(/private|[a-f0-9]{64}/);
    expect(JSON.parse(mismatch.stdout)).toMatchObject({
      match: false,
      tables: { events: { match: false } },
    });
    const incomplete = { ...before, tables: { ...(before.tables as object), users: undefined } };
    expect(run(incomplete)).toMatchObject({
      status: 1,
      stdout: '',
      stderr: expect.stringMatching(/^After must be a complete svdt-tenant-v1 summary\./),
    });
    expect(() => compareTenantInventories(before, { ...before, private: 'extra' })).toThrow();
    await db.exec('ALTER TABLE svdt.users DISABLE ROW LEVEL SECURITY');
    await expect(capture(tenant)).rejects.toThrow('Tenant inventory unavailable');
    expect(bootstrap).not.toHaveBeenCalled();
  } finally {
    await db.close();
    rmSync(dir, { force: true, recursive: true });
  }
}, 30000);

it('requires an explicit database and one tenant UUID without leaking connection details', () => {
  const cli = fileURLToPath(new URL('../src/tenant-inventory-cli.ts', import.meta.url));
  const id = '00000000-0000-4000-8000-000000000000';
  for (const [url, args] of [
    ['', [id]],
    ['postgres://private:secret@invalid.invalid/db', ['invalid']],
    ['postgres://private:secret@invalid.invalid/db', [id, id]],
  ] as const) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url, POSTGRES_URL: '' },
    });
    expect(result).toMatchObject({
      status: 1,
      stdout: '',
      stderr: expect.stringMatching(/^Tenant inventory unavailable\./),
    });
    expect(result.stderr).not.toMatch(/secret|private|invalid.invalid/);
  }
});
