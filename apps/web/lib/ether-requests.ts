import type { EtherEntry } from '@svdt/importers/ether';

// The preview already deduplicates hashes and sorts by block and transaction index.
// Number against the full list so adding replies does not renumber pending requests.
export function receiptBatches(entries: readonly EtherEntry[]) {
  const requests = entries.flatMap(({ hash, receipt }, i) =>
    receipt
      ? []
      : [
          {
            jsonrpc: '2.0',
            method: 'eth_getTransactionReceipt',
            params: [hash],
            id: i + 1,
          },
        ],
  );
  const batches = [];
  for (let i = 0; i < requests.length; i += 50) batches.push(requests.slice(i, i + 50));
  return batches;
}
