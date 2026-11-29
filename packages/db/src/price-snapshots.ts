import type { PriceQuote } from '@svdt/domain';
import { and, eq } from 'drizzle-orm';
import type { Tx } from './client';
import { priceSnapshots, users } from './schema';

export async function savePriceSnapshot(
  tx: Tx,
  tenantId: string,
  userId: string,
  id: string,
  quotes: PriceQuote[],
) {
  const [owner] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .for('key share');
  if (!owner) return null;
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
