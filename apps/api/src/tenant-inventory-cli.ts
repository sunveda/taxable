import { createDatabase, tenantInventory } from '@svdt/db';
import { z } from 'zod';
import { databaseUrl } from './env';

async function capture() {
  const args = process.argv.slice(2);
  const tenant = z.uuid().safeParse(args[0]);
  if (args.length !== 1 || !tenant.success) throw new Error('Expected one tenant UUID');
  // This operator command must never fall back to creating the local demo database.
  const configured = process.env['DATABASE_URL'] ?? process.env['POSTGRES_URL'] ?? '';
  if (!/^postgres(ql)?:\/\//.test(configured)) throw new Error('Expected PostgreSQL');
  const { url, caCert } = databaseUrl();
  const db = await createDatabase(url, caCert ? { caCert } : {});
  try {
    return await tenantInventory(db, tenant.data);
  } finally {
    await db.close();
  }
}

try {
  console.log(JSON.stringify(await capture()));
} catch {
  console.error(
    'Tenant inventory unavailable. Check the tenant UUID, PostgreSQL connection and schema.',
  );
  process.exitCode = 1;
}
