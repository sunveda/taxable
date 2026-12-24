import type { Calculation, OverrideRow } from './api-types';

type Entry = Pick<OverrideRow, 'id' | 'eventId' | 'action'>;

// Use only visible history and the outcomes from its calculation. A newer history
// read can include an undo that the calculation has not processed yet.
export function correctionLinks(
  entries: readonly Entry[],
  outcomes: ReadonlyMap<string, Calculation['overrides'][number]>,
) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const withdrawals = new Map<string, string[]>();
  const originals = new Map<string, string>();
  for (const entry of entries) {
    if (entry.action.type !== 'revoke') continue;
    const undo = outcomes.get(entry.id);
    const target = byId.get(entry.action.overrideId);
    const original = outcomes.get(entry.action.overrideId);
    if (
      undo?.status !== 'applied' ||
      undo.eventId !== entry.eventId ||
      !target ||
      target.eventId !== entry.eventId ||
      target.action.type === 'revoke' ||
      original?.status !== 'revoked' ||
      original.eventId !== target.eventId
    )
      continue;
    originals.set(entry.id, target.id);
    const ids = withdrawals.get(target.id);
    if (ids) ids.push(entry.id);
    else withdrawals.set(target.id, [entry.id]);
  }
  return { originals, withdrawals };
}
