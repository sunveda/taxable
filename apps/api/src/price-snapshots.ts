import { dec, type PriceQuote } from '@svdt/domain';

/** Source order and harmless differences in serialization must not change a saved quote set. */
export function normalizeQuotes(input: PriceQuote[]) {
  const quotes = new Map<string, PriceQuote>();
  for (const row of input) {
    const timestamp = new Date(row.timestamp).toISOString();
    const unitPrice = dec(row.unitPrice).toFixed();
    const key = JSON.stringify([row.asset, row.currency, timestamp, row.source]);
    const previous = quotes.get(key);
    if (previous && previous.unitPrice !== unitPrice) return null;
    quotes.set(key, { ...row, timestamp, unitPrice });
  }
  return [...quotes.keys()].sort().map((key) => quotes.get(key)!);
}
