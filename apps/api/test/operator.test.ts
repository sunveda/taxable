import { createDatabase } from '@svdt/db';
import { expect, it, vi } from 'vitest';
import { operatorAction, runOperatorAction } from '../src/operator';

it.each(['bootstrap', 'migrate', 'readiness', 'tenant-inventory', 'create-key'])(
  'keeps %s off the public request path',
  (svdt) => {
    expect(operatorAction({ requestContext: {}, svdt, name: 'web' })).toBeNull();
    expect(operatorAction({ requestContext: null, body: JSON.stringify({ svdt }) })).toBeNull();
  },
);

it.each([
  { svdt: 'unrecognized' },
  { svdt: 'tenant-inventory' },
  { svdt: 'tenant-inventory', tenantId: 'invalid' },
  { svdt: 'create-key' },
  { svdt: 'create-key', name: '   ' },
  { svdt: 'create-key', name: 'web', tenant: 42 },
])('rejects invalid invocations before dispatch', (event) => {
  expect(() => operatorAction(event)).toThrow('Invalid operator action');
});

it('checks readiness without bootstrapping or applying migrations', async () => {
  const database = await createDatabase();
  const migrateScript = vi.spyOn(database, 'exec');
  const bootstrap = vi.fn(async () => ({ bootstrapped: 'demo' }));
  const run = (svdt: string) =>
    runOperatorAction(
      operatorAction({ svdt })!,
      database,
      new URL('../../../packages/db/migrations/', import.meta.url),
      bootstrap,
    );
  try {
    expect(await run('readiness')).toEqual({ ready: false, reason: 'database' });
    expect(migrateScript).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(await run('migrate')).toMatchObject({ applied: expect.arrayContaining(['0001_init']) });
    migrateScript.mockClear();
    expect(await run('readiness')).toEqual({ ready: true });
    expect(migrateScript).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
  } finally {
    await database.close();
  }
}, 30000);

it('delegates bootstrap only on request and preserves named key creation', async () => {
  const database = await createDatabase();
  const bootstrap = vi.fn(async () => ({ bootstrapped: 'demo' }));
  const run = (event: unknown) =>
    runOperatorAction(
      operatorAction(event)!,
      database,
      new URL('../../../packages/db/migrations/', import.meta.url),
      bootstrap,
    );
  try {
    expect(await run({ svdt: 'bootstrap' })).toEqual({ bootstrapped: 'demo' });
    expect(await run({ svdt: 'create-key', name: 'test' })).toMatchObject({
      applied: expect.arrayContaining(['0001_init']),
      key: expect.any(String),
    });
    expect(bootstrap).toHaveBeenCalledTimes(1);
  } finally {
    await database.close();
  }
}, 30000);
