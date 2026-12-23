import { Decimal, dec, type LedgerEvent } from '@svdt/domain';
import type { SpecificIdentification } from './types';

export class IdentificationError extends Error {}

// At most 128 characters per input quantity, with up to 10,000 entries.
// Keep even the smallest fraction when checking the sum against the sent amount.
const ExactSum = Decimal.clone({ precision: 270 });

export function indexIdentifications(
  choices: readonly SpecificIdentification[],
  events: readonly LedgerEvent[],
  allowed: boolean,
) {
  const pending = new Map<string, SpecificIdentification>();
  if (!choices.length) return pending;
  if (!allowed)
    throw new IdentificationError(
      'Specific lots require a per-wallet rule pack that supports identification.',
    );
  for (const choice of choices) {
    if (!choice.reference.trim())
      throw new IdentificationError('Include a record reference for each identification.');
    if (pending.has(choice.eventId))
      throw new IdentificationError('Supply only one identification per trade.');
    pending.set(choice.eventId, choice);
  }
  const seen = new Set<string>();
  for (const event of events) {
    const choice = pending.get(event.id);
    if (!choice) continue;
    if (seen.has(event.id)) throw new IdentificationError('The selected event ID is ambiguous.');
    seen.add(event.id);
    if (
      event.kind !== 'trade' ||
      event.accountId !== choice.accountId ||
      event.sent.asset !== choice.asset
    )
      throw new IdentificationError(
        'The selection must match the outgoing asset and wallet of a trade.',
      );
    const ids = new Set<string>();
    let total = new ExactSum(0);
    if (!choice.lots.length || choice.lots.length > 10000)
      throw new IdentificationError('Select between 1 and 10000 lots for each trade.');
    for (const { lotId, quantity } of choice.lots) {
      if (!lotId.trim() || ids.has(lotId))
        throw new IdentificationError('Provide each selected lot ID exactly once per trade.');
      ids.add(lotId);
      if (
        typeof quantity !== 'string' ||
        quantity.length > 128 ||
        !/^\d+(?:\.\d+)?$/.test(quantity) ||
        !dec(quantity).gt(0)
      )
        throw new IdentificationError(
          'Each identified quantity must be a positive decimal string.',
        );
      total = total.plus(quantity);
    }
    if (!total.eq(event.sent.quantity))
      throw new IdentificationError(
        'Selected quantities must equal the entire outgoing trade quantity, excluding fees.',
      );
  }
  return pending;
}
