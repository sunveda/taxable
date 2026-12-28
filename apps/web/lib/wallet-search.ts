type EtherReference = {
  hash: string;
  counterparty: string;
  receipt?: { movements: readonly { asset: string }[] };
};
type SolanaReference = {
  signature: string;
  tokenBalances?: { accounts: readonly { account: string; mint: string }[] };
};

// Only references shown in the preview. No amounts, source metadata or unrelated keys.
export function etherMatches(entry: EtherReference, term: string) {
  const text = term.trim().toLowerCase();
  return (
    !text ||
    entry.hash.toLowerCase().includes(text) ||
    entry.counterparty.toLowerCase().includes(text) ||
    !!entry.receipt?.movements.some((m) => m.asset.toLowerCase().includes(text))
  );
}

// Keep the receipt preview bounded while surfacing a matching contract beyond the first five.
export function receiptPreview<T extends { asset: string }>(movements: readonly T[], term: string) {
  const text = term.trim().toLowerCase();
  if (!text || movements.length <= 5) return movements.slice(0, 5);
  const matches = movements.filter((m) => m.asset.toLowerCase().includes(text));
  if (!matches.length) return movements.slice(0, 5);
  return [...matches, ...movements.filter((m) => !m.asset.toLowerCase().includes(text))].slice(
    0,
    5,
  );
}

export function solanaMatches(entry: SolanaReference, term: string) {
  const text = term.trim();
  return (
    !text ||
    entry.signature.includes(text) ||
    !!entry.tokenBalances?.accounts.some((a) => a.account.includes(text) || a.mint.includes(text))
  );
}
