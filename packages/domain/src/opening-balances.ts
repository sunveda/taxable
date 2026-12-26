import { dec } from './decimal';
import type { OpeningPosition } from './ledger';

export function normalizeOpeningBalances(positions: Omit<OpeningPosition, 'reason'>[]) {
  const byAccountAsset = new Map<string, Omit<OpeningPosition, 'reason'>>();
  for (const { accountId, asset, asOf, lots } of positions) {
    const key = JSON.stringify([accountId, asset]);
    if (byAccountAsset.has(key)) return { error: 'Declare each account and asset once.' } as const;
    const effective = new Date(asOf).toISOString();
    const normalized = lots.map(({ acquiredAt, costBasis, quantity }) => ({
      acquiredAt: new Date(acquiredAt).toISOString(),
      costBasis: dec(costBasis).toFixed(),
      quantity: dec(quantity).toFixed(),
    }));
    if (normalized.some((lot) => lot.acquiredAt > effective))
      return { error: 'A lot cannot be acquired after the opening balance takes effect.' } as const;
    // The submitted lot order breaks ties for lots with the same acquisition time.
    byAccountAsset.set(key, { accountId, asset, asOf: effective, lots: normalized });
  }
  return { positions: [...byAccountAsset.keys()].sort().map((key) => byAccountAsset.get(key)!) };
}
