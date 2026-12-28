// Only search public references already displayed in this local list.
export interface BitcoinSearchEntry {
  id?: string;
  spendingId?: string;
  parentId?: string;
  address?: string;
  recipient?: string;
}

export const bitcoinPageSize = 25;

// An input references one exact transaction, even when several IDs share a prefix.
export function spendingPosition(rows: readonly { id: string }[], spendingId: string) {
  const index = rows.findIndex((row) => row.id === spendingId);
  if (index < 0) return undefined;
  return { index, start: index - (index % bitcoinPageSize) };
}

export function bitcoinMatches(item: BitcoinSearchEntry, term: string) {
  const folded = term.toLowerCase();
  // Hashes and SegWit addresses are normalized to lowercase by the importer.
  if (
    item.id?.includes(folded) ||
    item.parentId?.includes(folded) ||
    item.spendingId?.includes(folded)
  )
    return true;
  const address = item.address ?? item.recipient;
  return address?.includes(address.startsWith('bc1') ? folded : term) ?? false;
}
