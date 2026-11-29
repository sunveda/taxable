import type { PriceQuote } from '@svdt/domain';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import type { Tx } from './client';
import { lockSnapshotOwner } from './repo';
import { priceSnapshots } from './schema';

export async function savePriceSnapshot(
  tx: Tx,
  tenantId: string,
  userId: string,
  id: string,
  quotes: PriceQuote[],
) {
  if (!(await lockSnapshotOwner(tx, tenantId, userId))) return null;
  const inserted = await tx
    .insert(priceSnapshots)
    .values({ tenantId, userId, id, quotes })
    .onConflictDoNothing()
    .returning({ id: priceSnapshots.id });
  return { created: inserted.length > 0, snapshot: { id, quoteCount: quotes.length } };
}

export async function getPriceSnapshot(tx: Tx, tenantId: string, userId: string, id: string) {
  const [snapshot] = await tx
    .select({ id: priceSnapshots.id, quotes: priceSnapshots.quotes })
    .from(priceSnapshots)
    .where(
      and(
        eq(priceSnapshots.tenantId, tenantId),
        eq(priceSnapshots.userId, userId),
        eq(priceSnapshots.id, id),
      ),
    );
  return snapshot;
}

export function listPriceSnapshots(tx: Tx, tenantId: string, userId: string, cursor?: string) {
  return tx
    .select({
      id: priceSnapshots.id,
      quoteCount: sql<number>`jsonb_array_length(${priceSnapshots.quotes})`,
    })
    .from(priceSnapshots)
    .where(
      and(
        eq(priceSnapshots.tenantId, tenantId),
        eq(priceSnapshots.userId, userId),
        cursor ? gt(priceSnapshots.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(priceSnapshots.id))
    .limit(51);
}
