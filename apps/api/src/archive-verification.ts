import { createHash } from 'node:crypto';
import { getUser, verificationRecords, withTenant, type Database } from '@svdt/db';
import { digest, verifyReport } from './report-provenance';

const format = 'svdt-archives-v1' as const;

async function summarize<T extends { id: string }>(
  userId: string,
  group: string,
  read: (cursor?: string) => PromiseLike<T[]>,
  fingerprint: (row: T) => string | null,
) {
  const checksum = createHash('sha256').update(JSON.stringify([format, userId, group]));
  let cursor: string | undefined;
  let count = 0;
  for (;;) {
    const rows = await read(cursor);
    if (!rows.length) break;
    for (const row of rows) {
      const value = fingerprint(row);
      if (!value) return null;
      checksum.update(value);
      count++;
      cursor = row.id;
    }
  }
  return { count, sha256: checksum.digest('hex') };
}

export function verifyArchives(database: Database, tenantId: string, userId: string) {
  return withTenant(
    database,
    tenantId,
    async (tx) => {
      const user = await getUser(tx, tenantId, userId);
      if (!user) return null;
      const records = verificationRecords(tx, tenantId, user.id);
      const priceSnapshots = await summarize(
        user.id,
        'priceSnapshots',
        records.prices,
        ({ id, quotes }) => (digest(quotes) === id ? id : null),
      );
      if (!priceSnapshots) return 'invalid' as const;
      const openingBalances = await summarize(
        user.id,
        'openingBalances',
        records.balances,
        ({ id, currency, positions }) => (digest({ currency, positions }) === id ? id : null),
      );
      if (!openingBalances) return 'invalid' as const;
      const sources = await records.sourceIds();
      const calculations = await summarize(user.id, 'calculations', records.reports, (row) => {
        try {
          const { payload } = verifyReport(JSON.parse(row.reportJson), row.id);
          const pack = payload.rulePack;
          if (
            payload.taxYear !== row.taxYear ||
            !pack ||
            typeof pack !== 'object' ||
            !('id' in pack) ||
            pack.id !== row.jurisdiction
          )
            return null;
          // Legacy reports predate captured references. Preserve the distinction from an empty map.
          if (row.sourceRefs !== null) {
            if (typeof row.sourceRefs !== 'object' || Array.isArray(row.sourceRefs)) return null;
            for (const ref of Object.values(row.sourceRefs)) {
              if (
                !sources.has(ref.importId) ||
                typeof ref.sourceRef !== 'string' ||
                !ref.sourceRef.trim()
              )
                return null;
            }
          }
          return digest(row);
        } catch {
          // A malformed archive must not reveal its JSON or parser error to the caller.
          return null;
        }
      });
      if (!calculations) return 'invalid' as const;
      return { format, priceSnapshots, openingBalances, calculations };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
