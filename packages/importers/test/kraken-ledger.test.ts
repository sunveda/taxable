import { expect, it } from 'vitest';
import { importCsv } from '../src';
import { krakenLedgerPages } from '../src/kraken-ledger';

const debit = {
  refid: 'T-22',
  time: 1735689600.123456,
  type: 'trade',
  subtype: '',
  aclass: 'currency',
  asset: 'ZUSD',
  amount: '-40.0000',
  fee: '0.0100',
  balance: '12345.6789',
};
const credit = { ...debit, asset: 'XXBT', amount: '0.00040000', fee: '0.0000' };
function page(ledger: Record<string, unknown>, count: number | null = null, next?: string) {
  return JSON.stringify({
    error: [],
    result: { ledger, count, ...(next ? { cursor: { next } } : {}) },
  });
}
const both = { L1: debit, L2: credit };
const first = page({ L1: debit }, null, 'private-cursor');
const last = page({ L2: credit });
function review(...texts: string[]) {
  const result = krakenLedgerPages(texts);
  if ('error' in result) throw new Error(result.error);
  return result;
}

it('reunites a trade split across replies and round-trips IDs, fees and fractional UTC time', () => {
  const a = review(first, last);
  expect(a.events).toBe(1);
  expect(a.rows).toBe(2);
  expect(a.pages).toEqual([
    { rows: 1, firstLine: 2, lastLine: 2 },
    { rows: 1, firstLine: 3, lastLine: 3 },
  ]);
  expect(a.warnings).toEqual([]);
  expect(a.csv).toContain('2025-01-01T00:00:00.123456Z');
  expect(JSON.stringify(a)).not.toMatch(/12345\.6789|private-cursor/);
  expect(a.csv).toBe(review(page(both, 2)).csv);
  const imported = importCsv(a.csv, { accountId: 'mine', importerId: a.importerId });
  expect(imported.events).toMatchObject([
    {
      id: 'kraken:mine:T-22',
      kind: 'trade',
      timestamp: '2025-01-01T00:00:00.123Z',
      sent: { asset: 'fiat:USD', quantity: '40' },
      received: { asset: 'BTC', quantity: '0.0004' },
      fee: { asset: 'fiat:USD', quantity: '0.01' },
    },
  ]);
});
it('reports unsupported rows at the original page and generated CSV line without echoing values', () => {
  const result = review(
    first,
    page({ L2: credit, L3: { ...debit, refid: 'T-23', type: 'margin' } }),
  );
  expect(result.warnings).toEqual([{ page: 2, row: 2, line: 4 }]);
  expect(result.events).toBe(1);
  expect(result.csv).toContain('margin');
});
it('rejects repeated IDs with both source positions even when the values match', () => {
  expect(krakenLedgerPages([first, page({ L1: debit })])).toEqual({
    error: 'duplicate',
    page: 2,
    row: 1,
    first: { page: 1, row: 1 },
  });
});
it('does not rely on full-page count, and requires a final short offset page', () => {
  const fifty = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => ['L' + i, { ...credit, refid: 'R' + i, type: 'deposit' }]),
  );
  const full = page(fifty, 250000);
  expect(krakenLedgerPages([full])).toEqual({ error: 'paging', page: 1 });
  expect(krakenLedgerPages([page(fifty)])).toEqual({ error: 'paging', page: 1 });
  expect(review(full, page({}, 50)).events).toBe(50);
  expect(review(full, page({ L50: { ...credit, type: 'deposit' } }, 51)).events).toBe(51);
  expect(krakenLedgerPages([full, page({}, 52)])).toEqual({ error: 'paging', page: 2 });
  expect(krakenLedgerPages([page(fifty, 2), page({}, 50)])).toMatchObject({ error: 'paging' });
});
it.each([
  [first],
  [first, page({ L2: credit }, null, 'private-cursor'), last],
  [first, page({ L2: credit }, 2)],
  [page(both, 2), page({}, 2)],
  [first, page({ L2: { ...credit, time: debit.time + 5 } })],
  [page(both, 3)],
])('withholds incomplete, out-of-order or mixed pagination', (...pages) => {
  expect(krakenLedgerPages(pages)).toMatchObject({ error: 'paging' });
});
it.each([
  { asset: '=SUM(A1)' },
  { asset: 'BTC,USD' },
  { asset: 'XXBT\nUSD' },
  { aclass: 'tokenized_asset' },
  { time: '1735689600' },
  { subtype: '=HYPERLINK()' },
  { refid: '-1' },
  { type: '@fn' },
  { amount: '1e12' },
  { fee: '-0.1' },
  { amount: 4.1 },
  { balance: 'oops' },
  { api_key: 'private' },
])('rejects an unsafe or unsupported entry', (change) => {
  expect(krakenLedgerPages([page({ L1: { ...debit, ...change } })])).toEqual({
    error: 'record',
    page: 1,
    row: 1,
  });
});
it('rejects duplicate JSON keys including escaped spellings, provider errors and extraneous metadata', () => {
  for (const text of [
    '{',
    page({ L1: { ...debit, time: 1735689600.1234567 } }),
    page(both).replace('"L1":', '"L\\u0031":{}, "L1":'),
    page(both).replace('"amount":', '"am\\u006funt":"42","amount":'),
    page(both).replace('"error":[]', '"error":["private"]'),
    page(both).replace('"count":null', '"api_key":"private","count":null'),
    page(both).replace('1735689600.123456', '1735689600.123456001'),
  ])
    expect(krakenLedgerPages([text])).toEqual({ error: 'page', page: 1 });
});
it('bounds selection and UTF-8 input and omits empty exports', () => {
  expect(krakenLedgerPages(['あ'.repeat(1500000)])).toEqual({ error: 'files' });
  expect(krakenLedgerPages([])).toEqual({ error: 'files' });
  expect(krakenLedgerPages(Array<string>(101).fill(last))).toEqual({ error: 'files' });
  expect(krakenLedgerPages([page({}, 0)])).toEqual({ error: 'empty' });
});
