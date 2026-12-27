import { expect, it } from 'vitest';
import type { EtherEntry } from '@svdt/importers/ether';
import { receiptBatches } from './ether-requests';

const hash = (i: number) => '0x' + i.toString(16).padStart(64, '0');
const entry = (i: number): EtherEntry => ({
  hash: hash(i),
  page: 1,
  row: i,
  timestamp: '2026-01-01',
  type: 'unknown',
  reason: 'failed',
  fee: '',
  amount: '',
  counterparty: 'sensitive',
});
const matched = {
  ...entry(2),
  receipt: {
    page: 2,
    row: 1,
    gasUsed: '21000',
    effectiveGasPriceWei: '1',
    executionFeeWei: '21000',
    payer: 'wallet' as const,
    logCount: 0,
    movements: [],
  },
};
it('offers no request when every row has a receipt', () => {
  expect(receiptBatches([matched])).toEqual([]);
});
it('includes failed and review rows, skips matched hashes and sends no source metadata', () => {
  const rows = [entry(1), matched, entry(3)];
  const before = structuredClone(rows);
  expect(receiptBatches(rows)).toEqual([
    [
      { jsonrpc: '2.0', method: 'eth_getTransactionReceipt', params: [hash(1)], id: 1 },
      { jsonrpc: '2.0', method: 'eth_getTransactionReceipt', params: [hash(3)], id: 3 },
    ],
  ]);
  expect(rows).toEqual(before);
});
it.each([1, 50, 51, 100, 101])(
  'partitions %i sorted preview rows without omissions or repeated IDs',
  (n) => {
    const batches = receiptBatches(Array.from({ length: n }, (_, i) => entry(i + 1)));
    expect(batches).toHaveLength(Math.ceil(n / 50));
    expect(batches.every((batch) => batch.length > 0 && batch.length <= 50)).toBe(true);
    expect(batches.flat().map((q) => [q.id, q.params])).toEqual(
      Array.from({ length: n }, (_, i) => [i + 1, [hash(i + 1)]]),
    );
  },
);
