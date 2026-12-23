import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createDatabase, databaseInventory, tenantInventory } from '@svdt/db';
import { z } from 'zod';
import { databaseUrl } from './env';
import { databaseInventoryAction } from './operator';

async function readRoster(path: string) {
  const bytes = await readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path));
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return databaseInventoryAction.parse(JSON.parse(text));
}

async function capture() {
  const args = process.argv.slice(2);
  const batch = args.length === 2 && args[0] === '--database';
  if (!batch && args.length !== 1) throw new Error('Expected one tenant UUID or a roster file');
  const selection = batch ? await readRoster(args[1]!) : z.uuid().parse(args[0]);
  // This operator command must never fall back to creating the local demo database.
  const configured = process.env['DATABASE_URL'] ?? process.env['POSTGRES_URL'] ?? '';
  if (!/^postgres(ql)?:\/\//.test(configured)) throw new Error('Expected PostgreSQL');
  const { url, caCert } = databaseUrl();
  const db = await createDatabase(url, caCert ? { caCert } : {});
  try {
    return typeof selection === 'string'
      ? await tenantInventory(db, selection)
      : await databaseInventory(db, selection.tenantIds, selection.detail);
  } finally {
    await db.close();
  }
}

try {
  console.log(JSON.stringify(await capture()));
} catch {
  console.error(
    'Tenant inventory unavailable. Check the tenant UUID or complete roster, PostgreSQL connection and schema.',
  );
  process.exitCode = 1;
}
