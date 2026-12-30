import { expect, it } from 'vitest';
import { importCsv } from '../src';
import { coinbaseFills } from '../src/coinbase-fills';

const buy = {
  entry_id: 'fill-1',
  trade_id: 'private-trade',
  order_id: 'private-order',
  user_id: 'private-user',
  retail_portfolio_id: 'private-portfolio',
  side: 'BUY',
  product_id: 'BTC-USD',
  trade_type: 'FILL',
  trade_time: '2026-01-02T00:00:00.123456789Z',
  price: '30000',
  size: '0.010000000000000001',
  size_in_quote: false,
  commission: '0.10',
  commission_detail_total: { total_commission: '0.1', gst_commission: '0' },
  future_legs: [],
};
const sell = {
  ...buy,
  entry_id: 'fill-2',
  trade_id: 'private-second',
  order_id: 'private-sale',
  side: 'SELL',
  size: '0.001',
  price: '35000.12',
  trade_time: '2026-01-02T00:00:00.123456790Z',
  commission: '0',
  commission_detail_total: undefined,
};
const page = (...fills: unknown[]) =>
  JSON.stringify({ fills, cursor: 'private-token', proof_token_required: false });
function report(...pages: string[]) {
  const result = coinbaseFills(pages);
  if ('error' in result) throw Error(JSON.stringify(result));
  return result;
}

it('round-trips exact gross USD and separate commissions in chronological order, retaining only fill IDs', () => {
  const a = report(
    page(sell, buy),
    page({ ...buy, price: '30000.00', sequence_timestamp: 'private-time' }),
  );
  expect(a.csv).toBe(report(page(buy), page(sell)).csv);
  expect(JSON.stringify(a)).not.toContain('private');
  expect(a).toMatchObject({
    repeats: 1,
    hasCommission: true,
    pages: [
      { rows: 2, repeats: 0, cursor: true },
      { rows: 1, repeats: 1, cursor: true },
    ],
  });
  expect(a.rows[0]).toMatchObject({
    position: { page: 1, row: 2 },
    repeats: [{ page: 2, row: 1 }],
    time: buy.trade_time,
  });
  expect(a.csv).toContain(sell.trade_time);
  const res = importCsv(a.csv, { accountId: 'one' });
  expect(res.warnings).toEqual([]);
  expect(res.importer.id).toBe('svdt.canonical.v1');
  expect(res.events).toMatchObject([
    {
      kind: 'trade',
      id: 'canonical:one:cb-advanced:fill-1',
      timestamp: '2026-01-02T00:00:00.123Z',
      sent: { asset: 'fiat:USD', quantity: '300.00000000000003' },
      received: { asset: 'BTC', quantity: buy.size },
      fee: { asset: 'fiat:USD', quantity: '0.1' },
    },
    {
      kind: 'trade',
      id: 'canonical:one:cb-advanced:fill-2',
      sent: { asset: 'BTC', quantity: '0.001' },
      received: { asset: 'fiat:USD', quantity: '35.00012' },
    },
  ]);
  expect(res.events[1]).not.toHaveProperty('fee');
  expect(importCsv(a.csv, { accountId: 'two' }).events[0]?.id).not.toBe(res.events[0]?.id);
});

it('retains multiple executions for one order and totals only distinct fills by asset and side', () => {
  const second = { ...buy, trade_id: 'trade-2', entry_id: 'fill-3', size: '0.02', price: '30001' };
  const third = { ...sell, trade_id: 'trade-3', entry_id: 'fill-4', product_id: 'ETH-USD' };
  const a = report(page(buy, second), page(second, sell, third));
  expect(a.rows).toHaveLength(4);
  expect(a.totals).toEqual([
    {
      asset: 'BTC',
      side: 'BUY',
      count: 2,
      quantity: '0.030000000000000001',
      gross: '900.02000000000003',
      commission: '0.2',
    },
    { asset: 'BTC', side: 'SELL', count: 1, quantity: '0.001', gross: '35.00012', commission: '0' },
    { asset: 'ETH', side: 'SELL', count: 1, quantity: '0.001', gross: '35.00012', commission: '0' },
  ]);
  expect(report(JSON.stringify({ fills: [sell] })).hasCommission).toBe(false);
});

it('does not round a long product, or discard a small fill when aggregating', () => {
  const large = '123456789012345678.123456789012';
  const tiny = '0.000000000000000001';
  const a = report(
    page(
      { ...sell, size: large, price: large },
      { ...sell, size: tiny, price: tiny, entry_id: 'tiny', trade_id: 'tiny' },
    ),
  );
  const units = BigInt(large.replace('.', '') + '000000');
  const product = String(units * units + 1n);
  expect(a.totals[0]?.gross).toBe(product.slice(0, -36) + '.' + product.slice(-36));
  expect(importCsv(a.csv, { accountId: 'test' }).warnings).toEqual([]);
});

it.each([
  { price: '31000' },
  { side: 'SELL' },
  { trade_id: 'changed' },
  { order_id: 'changed' },
  { entry_id: 'different' },
  { trade_time: '2026-01-02T00:00:00.123456788Z' },
  { commission: '0.2', commission_detail_total: undefined },
])('blocks a conflicting repeat with both source positions (%j)', (change) => {
  expect(coinbaseFills([page(sell, buy), page({ ...buy, ...change })])).toEqual({
    error: 'conflict',
    page: 2,
    row: 1,
    first: { page: 1, row: 2 },
  });
});

it.each([
  ['mixed', { user_id: 'other' }],
  ['mixed', { retail_portfolio_id: 'other' }],
  ['amount', { price: 1 }],
  ['amount', { size: '1e2' }],
  ['amount', { size: '0' }],
  ['amount', { price: '-12' }],
  ['amount', { price: '123456789012345678.123456789012345678' }],
  ['fees', { commission: '-1' }],
  ['fees', { commission: undefined }],
  ['fees', { commission: '301' }],
  ['fees', { commission_detail_total: { total_commission: '0.2' } }],
  ['fees', { commission_detail_total: { total_commission: '0.1', withholding_commission: '0.1' } }],
  ['fill', { entry_id: '=1' }],
  ['fill', { entry_id: 'x,y' }],
  ['fill', { trade_id: 1 }],
  ['fill', { order_id: '' }],
  ['fill', { product_id: 'EUR-USD' }],
  ['fill', { product_id: 'BTC-USDC' }],
  ['fill', { product_id: 'BTC-PERP-USD' }],
  ['fill', { trade_type: 'REVERSAL' }],
  ['fill', { side: '' }],
  ['fill', { size_in_quote: true }],
  ['fill', { future_legs: [{}] }],
  ['fill', { size_in_quote: undefined }],
  ['fill', { extra_fees: '1' }],
  ['fill', { trade_time: '2026-02-29T00:00:00Z' }],
  ['fill', { trade_time: '2026-03-30T00:00:00' }],
] as const)('blocks the full file on %s (%j)', (error, change) => {
  expect(coinbaseFills([page(sell, { ...buy, ...change })])).toEqual({ error, page: 1, row: 2 });
});

it('rejects untrusted envelopes, repeated object fields, extra pages and oversized input', () => {
  for (const text of [
    '[]',
    '{',
    '{"fills":{}}',
    '{"fills":[],"error":"private"}',
    '{"fills":[],"cursor":{}}',
    page(buy).replace('"size":', '"\\u0073ize":"1","size":'),
    '{"fills":[],"fills":[]}',
  ])
    expect(coinbaseFills([page(buy), text])).toEqual({ error: 'page', page: 2 });
  expect(coinbaseFills([JSON.stringify({ fills: [buy], proof_token_required: true })])).toEqual({
    error: 'proof',
    page: 1,
  });
  expect(coinbaseFills([page()])).toEqual({ error: 'empty' });
  for (const pages of [[], Array(101).fill(page()), ['x'.repeat(4 * 1024 * 1024 + 1)]])
    expect(coinbaseFills(pages)).toEqual({ error: 'size' });
});
