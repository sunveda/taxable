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
