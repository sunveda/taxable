import { matchTransfers } from '@svdt/domain';
import { calculateResolved } from './engine';
import { resolveOverrides } from './overrides';
import type { CalculationInput } from './types';

/** Calculate from normalized source events, including user corrections and automatic matches. */
export function calculateWithTransfers(input: CalculationInput) {
  const overrides = input.overrides ?? [];
  const currency = input.rulePack.reportingCurrency;
  const source = resolveOverrides(input.events, overrides, currency, input.receiptTokenRules);
  const spentWithdrawalIds = new Set<string>();
  for (const [id, treatment] of source.withdrawals) {
    if (treatment.as === 'spent') spentWithdrawalIds.add(id);
  }
  const matched = matchTransfers(source.events, { spentWithdrawalIds });

  // A correction may also target the derived transfer, e.g. the price of its network fee.
  // Preserve the original chronology and status of every correction against its own target.
  const transferIds = new Set(matched.matches.map((match) => match.transferId));
  const transferOverrides = overrides.filter((o) => transferIds.has(o.eventId));
  let events = matched.events;
  let outcomes = source.outcomes;
  if (transferOverrides.length) {
    const derived = resolveOverrides(events, transferOverrides, currency);
    events = derived.events;
    const byId = new Map(derived.outcomes.map((o) => [o.overrideId, o]));
    outcomes = outcomes.map((o) => byId.get(o.overrideId) ?? o);
  }
  return {
    ...calculateResolved(input, { ...source, events, outcomes }),
    transferMatches: matched.matches,
  };
}
