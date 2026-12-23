import { dec } from '@svdt/domain';
import type { Calculation } from '../../../lib/api-types';

export function lotOptions(report: Calculation) {
  const trades = new Map<
    string,
    { eventId: string; accountId: string; asset: string; disposedAt: string; quantity: string }
  >();
  for (const { kind, eventId, accountId, asset, disposedAt, quantity } of report.disposals) {
    if (kind !== 'sale' && kind !== 'swap') continue;
    const previous = trades.get(eventId);
    trades.set(eventId, {
      eventId,
      accountId,
      asset,
      disposedAt,
      quantity: dec(previous?.quantity ?? '0')
        .plus(quantity)
        .toFixed(),
    });
  }
  // These are original amounts, not a promise of availability. The API replays the ledger.
  const excluded = new Set<string>();
  const lots = report.lots.flatMap(
    ({ id, eventId, parentLotId, accountId, asset, acquiredAt, quantity, costBasis, origin }) => {
      if (origin === 'shortfall' || (parentLotId && excluded.has(parentLotId))) {
        excluded.add(id);
        return [];
      }
      return [{ id, eventId, accountId, asset, acquiredAt, quantity, costBasis }];
    },
  );
  return { trades: [...trades.values()], lots };
}
