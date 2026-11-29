import type { LedgerEvent } from './ledger';

export interface ImportConflict {
  eventId: string;
  reason: 'duplicate_in_file' | 'other_account';
  sourceRef?: string;
}

export function importConflict(
  event: LedgerEvent,
  reason: ImportConflict['reason'],
): ImportConflict {
  return {
    eventId: event.id,
    reason,
    ...(event.sourceRef !== undefined ? { sourceRef: event.sourceRef } : {}),
  };
}

/** Keep the first occurrence of each event ID, across the entire upload. */
export function partitionImportEvents(events: readonly LedgerEvent[]) {
  const unique: LedgerEvent[] = [];
  const conflictDetails: ImportConflict[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) {
      conflictDetails.push(importConflict(event, 'duplicate_in_file'));
    } else {
      seen.add(event.id);
      unique.push(event);
    }
  }
  return { unique, conflictDetails };
}
