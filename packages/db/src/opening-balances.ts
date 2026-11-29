import type { OpeningPosition } from '@svdt/domain';
import { and, eq } from 'drizzle-orm';
import type { Tx } from './client';
import { lockSnapshotOwner } from './repo';
import { openingBalances } from './schema';

export async function saveOpeningBalance(
  tx: Tx,
  tenantId: string,
  userId: string,
  id: string,
  currency: 'USD' | 'JPY',
  positions: Omit<OpeningPosition, 'reason'>[],
) {
  if (!(await lockSnapshotOwner(tx, tenantId, userId))) return null;
  const inserted = await tx
    .insert(openingBalances)
    .values({ tenantId, userId, id, currency, positions })
    .onConflictDoNothing()
    .returning({ id: openingBalances.id });
  return {
    created: inserted.length > 0,
    snapshot: { id, currency, positionCount: positions.length },
  };
}

export async function getOpeningBalance(tx: Tx, tenantId: string, userId: string, id: string) {
  const [snapshot] = await tx
    .select({
      id: openingBalances.id,
      currency: openingBalances.currency,
      positions: openingBalances.positions,
    })
    .from(openingBalances)
    .where(
      and(
        eq(openingBalances.tenantId, tenantId),
        eq(openingBalances.userId, userId),
        eq(openingBalances.id, id),
      ),
    );
  return snapshot;
}
