import { matchTransfers, type CurrencyCode, type LedgerEvent } from '@svdt/domain';
import { resolveOverrides } from './overrides';
import type { Override } from './types';

/** Resolve source decisions before pairing. Apply amounts only during calculation,
 * so neither fee pricing nor the immutable source ledger can be changed here. */
export function matchLedgerTransfers(
  events: readonly LedgerEvent[],
  overrides: readonly Override[],
  currency: CurrencyCode,
) {
  const protectedLegs = new Set<string>();
  if (
    overrides.some(
      ({ action }) => action.type === 'set_cost_basis' || action.type === 'classify_withdrawal',
    )
  ) {
    const source = resolveOverrides(events, overrides, currency);
    for (const [id, choice] of source.withdrawals) {
      if (choice.as === 'spent') protectedLegs.add(id);
    }
    for (const event of source.events) {
      if (event.kind === 'external_deposit' && event.costBasis) protectedLegs.add(event.id);
    }
  }
  const result = matchTransfers(events, { protectedLegs });
  const matchedIds = new Set<string>();
  if (overrides.length) {
    for (const { withdrawalId, depositId } of result.matches) {
      matchedIds.add(withdrawalId);
      matchedIds.add(depositId);
    }
  }
  return {
    ...result,
    matchedSources: matchedIds.size ? events.filter((e) => matchedIds.has(e.id)) : [],
  };
}

/** Legacy untagged corrections apply to both reports, so require the same pair in both. */
export function isCurrentLedgerTransfer(
  events: readonly LedgerEvent[],
  overrides: readonly Override[],
  transferId: string,
  currency: CurrencyCode | undefined,
) {
  const currencies = currency ? [currency] : ['USD', 'JPY'];
  return currencies.every((currency) =>
    matchLedgerTransfers(events, overrides, currency).matches.some(
      (m) => m.transferId === transferId,
    ),
  );
}

export type TransferCorrectionGuard = {
  transferId: string;
  currency: 'USD' | 'JPY';
  ledger: string;
  overrides: string;
};

/** Compare the complete mutable report inputs and recheck the source role before appending. */
export function currentTransferCorrection(
  events: readonly LedgerEvent[],
  overrides: readonly Override[],
  guard: TransferCorrectionGuard,
  eventId: string,
  action: {
    type: Override['action']['type'];
    currency?: CurrencyCode | undefined;
    as?: 'spent' | 'own_wallet' | undefined;
    proceeds?: string | undefined;
  },
  digest: (value: unknown) => string,
): boolean {
  if (digest(events) !== guard.ledger || digest(overrides) !== guard.overrides) return false;
  const pair = matchLedgerTransfers(events, overrides, guard.currency).matches.find(
    (m) => m.transferId === guard.transferId,
  );
  if (!pair) return false;
  if (action.type === 'set_cost_basis')
    return action.currency === guard.currency && pair.depositId === eventId;
  return (
    action.type === 'classify_withdrawal' &&
    action.as === 'spent' &&
    pair.withdrawalId === eventId &&
    (action.currency === guard.currency ||
      (action.currency === undefined && action.proceeds === undefined))
  );
}
