import type { LedgerEvent } from './ledger';

/**
 * Plan writes in file order, before splitting the inserts into batches.
 * Only the importer can identify a fee emitted by the same source row.
 * An independently supplied ID ending in ":fee" does not establish a pair.
 */
export function planImportWrites(
  events: readonly LedgerEvent[],
  pairedWithdrawals: ReadonlySet<number> | undefined,
  ownedElsewhere: (id: string) => boolean,
) {
  const seen = new Set<string>();
  const conflicts: string[] = [];
  const accepted: LedgerEvent[] = [];
  const pairedIds = new Set<string>();
  let skippedWithdrawalPairs = 0;
  function claim(id: string) {
    const blocked = seen.has(id) || ownedElsewhere(id);
    seen.add(id);
    if (blocked) conflicts.push(id);
    return !blocked;
  }
  for (let index = 0; index < events.length; index++) {
    const event = events[index]!;
    const available = claim(event.id);
    if (!pairedWithdrawals?.has(index)) {
      if (available) accepted.push(event);
      continue;
    }
    const fee = events[++index];
    if (
      event.kind !== 'external_withdrawal' ||
      fee?.kind !== 'fee' ||
      fee.id !== event.id + ':fee' ||
      !event.sourceRef ||
      fee.sourceRef !== event.sourceRef
    )
      throw new Error('Invalid withdrawal fee pair');
    // Claim both IDs even on conflict. A later repeat cannot take the first
    // candidate's place or change the existing fee through a second source row.
    const feeAvailable = claim(fee.id);
    if (available && feeAvailable) {
      accepted.push(event, fee);
      pairedIds.add(event.id);
      pairedIds.add(fee.id);
    } else skippedWithdrawalPairs++;
  }
  return { accepted, seen, conflicts, pairedIds, skippedWithdrawalPairs };
}
