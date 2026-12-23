import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Tx } from './client';
import { imports, openingBalances, priceSnapshots, savedCalculations } from './schema';

// Keep large JSON payloads on bounded pages, with all reads in the caller's snapshot.
const batch = 16;
export function verificationRecords(tx: Tx, tenantId: string, userId: string) {
  function scope(
    table: typeof priceSnapshots | typeof openingBalances | typeof savedCalculations,
    cursor?: string,
  ) {
    return and(
      eq(table.tenantId, tenantId),
      eq(table.userId, userId),
      cursor === undefined ? undefined : gt(table.id, cursor),
    );
  }

  return {
    async sourceIds() {
      const rows = await tx
        .select({ id: imports.id })
        .from(imports)
        .where(and(eq(imports.tenantId, tenantId), eq(imports.userId, userId)));
      return new Set(rows.map(({ id }) => id));
    },
    prices: (cursor?: string) =>
      tx
        .select({ id: priceSnapshots.id, quotes: priceSnapshots.quotes })
        .from(priceSnapshots)
        .where(scope(priceSnapshots, cursor))
        .orderBy(asc(priceSnapshots.id))
        .limit(batch),
    balances: (cursor?: string) =>
      tx
        .select({
          id: openingBalances.id,
          currency: openingBalances.currency,
          positions: openingBalances.positions,
        })
        .from(openingBalances)
        .where(scope(openingBalances, cursor))
        .orderBy(asc(openingBalances.id))
        .limit(batch),
    reports: (cursor?: string) =>
      tx
        .select({
          id: savedCalculations.id,
          taxYear: savedCalculations.taxYear,
          jurisdiction: savedCalculations.jurisdiction,
          reportJson: savedCalculations.reportJson,
          sourceRefs: savedCalculations.sourceRefs,
          savedAt: sql<string>`to_char(${savedCalculations.savedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(savedCalculations)
        .where(scope(savedCalculations, cursor))
        .orderBy(asc(savedCalculations.id))
        .limit(batch),
  };
}
