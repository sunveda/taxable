// Only search public references already displayed in this local list.
export interface BitcoinSearchEntry {
  id?: string;
  spendingId?: string;
  parentId?: string;
  address?: string;
  recipient?: string;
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
