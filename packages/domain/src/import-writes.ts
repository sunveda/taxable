import type { LedgerEvent } from './ledger';

// Grouped transactions can span multiple records. Use the first referenced record only.
export function importSourceLine(ref?: string) {
  const match = /^lines? ([1-9]\d*)(?:,|$)/.exec(ref ?? '');
  const line = Number(match?.[1]);
  return Number.isSafeInteger(line) ? line : null;
}

export interface ImportConflictLocation {
  issue: 'repeated_id' | 'other_account';
  line: number | null;
  firstLine: number | null;
  pairMember: 'withdrawal' | 'fee' | null;
}

// Never serialize an arbitrary saved field, even on an inconsistent receipt.
export function importConflictCsv(locations: readonly ImportConflictLocation[]) {
  const rows = ['issue,source_line,first_id_line,pair_member'];
  const valid = (n: number | null) => n === null || (Number.isSafeInteger(n) && n > 0);
  const ordered = [...locations].sort((a, b) => (a.line ?? Infinity) - (b.line ?? Infinity));
  for (const { issue, line, firstLine, pairMember } of ordered) {
    if (
      (issue !== 'repeated_id' && issue !== 'other_account') ||
      (pairMember !== null && pairMember !== 'withdrawal' && pairMember !== 'fee') ||
      !valid(line) ||
      !valid(firstLine) ||
      (issue === 'other_account' && firstLine !== null)
    )
      throw new Error('Invalid import conflict location');
    rows.push([issue, line, firstLine, pairMember].join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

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
  const seen = new Map<string, LedgerEvent>();
  const conflictLocations: ImportConflictLocation[] = [];
  const conflicts: string[] = [];
  const accepted: LedgerEvent[] = [];
  const pairedIds = new Set<string>();
  let skippedWithdrawalPairs = 0;
  function recordConflict(
    event: LedgerEvent,
    first?: LedgerEvent,
    pairMember: ImportConflictLocation['pairMember'] = null,
  ) {
    conflicts.push(event.id);
    conflictLocations.push({
      issue: first ? 'repeated_id' : 'other_account',
      line: importSourceLine(event.sourceRef),
      firstLine: first ? importSourceLine(first.sourceRef) : null,
      pairMember,
    });
  }
  function claim(event: LedgerEvent, pairMember: ImportConflictLocation['pairMember']) {
    const first = seen.get(event.id);
    if (!first) seen.set(event.id, event);
    if (!first && !ownedElsewhere(event.id)) return true;
    recordConflict(event, first, pairMember);
    return false;
  }
  for (let index = 0; index < events.length; index++) {
    const event = events[index]!;
    if (!pairedWithdrawals?.has(index)) {
      if (claim(event, null)) accepted.push(event);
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
    const available = claim(event, 'withdrawal');
    const feeAvailable = claim(fee, 'fee');
    if (available && feeAvailable) {
      accepted.push(event, fee);
      pairedIds.add(event.id);
      pairedIds.add(fee.id);
    } else skippedWithdrawalPairs++;
  }
  return {
    accepted,
    seen,
    conflicts,
    conflictLocations,
    recordConflict,
    pairedIds,
    skippedWithdrawalPairs,
  };
}
