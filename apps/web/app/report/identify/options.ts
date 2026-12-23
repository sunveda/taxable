import { Decimal } from '@svdt/domain';
import type { Calculation } from '../../../lib/api-types';

// Match the engine's identification check across 10,000 inputs of up to 128 characters.
const ExactSum = Decimal.clone({ precision: 270 });

export function splitBalance(quantity: string, rows: readonly { quantity: string }[]) {
  let left = new ExactSum(quantity);
  for (const row of rows) {
    if (
      row.quantity.length > 128 ||
      !/^\d+(?:\.\d+)?$/.test(row.quantity) ||
      !new ExactSum(row.quantity).gt(0)
    )
      return null;
    left = left.minus(row.quantity);
  }
  const status = left.isZero() ? 'balanced' : left.gt(0) ? 'remaining' : 'over';
  return { status, amount: left.abs().toFixed() } as const;
}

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
      quantity: new ExactSum(previous?.quantity ?? '0').plus(quantity).toFixed(),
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
