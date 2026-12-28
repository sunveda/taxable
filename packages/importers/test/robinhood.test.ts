import { expect, it } from 'vitest';
import { importCsv } from '../src';
import { robinhoodHistory } from '../src/robinhood';

const first = {
  quantity: '0.010000000000000001',
  effective_price: '30000',
  timestamp: '2026-03-15T03:02:01.123456Z',
};
const second = {
  quantity: '0.02',
  effective_price: '30001',
  timestamp: '2026-03-15T12:02:01.123457+09:00',
};
const buy = {
  id: '11111111-2222-4333-8444-555555555555',
  account_number: 'private-account',
  client_order_id: 'private-request',
  side: 'buy',
  symbol: 'BTC-USD',
  state: 'filled',
  type: 'limit',
  average_price: '1',
  created_at: 'not-execution-time',
  filled_asset_quantity: '0.030000000000000001',
  executions: [second, first],
  tax_withheld_amount: '0.00',
  estimated_tax_withholding_amount_remaining: 0,
};
const sell = {
  ...buy,
  id: '22222222-2222-4333-8444-555555555555',
  side: 'sell',
  state: 'canceled',
  executions: [second],
  filled_asset_quantity: '0.02',
};
const canceled = {
  ...sell,
  id: '33333333-2222-4333-8444-555555555555',
  executions: [],
  filled_asset_quantity: '0',
};
const page = (...results: unknown[]) => JSON.stringify({ next: null, previous: null, results });
function report(...pages: string[]) {
  const value = robinhoodHistory(pages);
  if ('error' in value) throw Error(JSON.stringify(value));
  return value;
}
it('imports individual buy and partial sell fills with exact USD legs and no account, cursor or client ID', () => {
  const result = report(
    page(sell, canceled),
    page(buy).replace('"next":null', '"next":"private-link"'),
  );
  expect(result).toMatchObject({
    orders: 3,
    unfilled: 1,
    canceledWithFills: 1,
    duplicates: 0,
    paginated: true,
  });
  expect(JSON.stringify(result)).not.toContain('private');
  const parsed = importCsv(result.csv, { accountId: 'rh' });
  expect(parsed.warnings).toEqual([]);
  expect(parsed.importer.id).toBe('svdt.canonical.v1');
  expect(parsed.events).toMatchObject([
    {
      kind: 'trade',
      id: 'canonical:rh:rh-' + buy.id + '-1',
      timestamp: '2026-03-15T03:02:01.123Z',
      sent: { asset: 'fiat:USD', quantity: '300.00000000000003' },
      received: { asset: 'BTC', quantity: first.quantity },
    },
    {
      kind: 'trade',
      sent: { asset: 'fiat:USD', quantity: '600.02' },
      received: { asset: 'BTC', quantity: '0.02' },
    },
    {
      kind: 'trade',
      sent: { asset: 'BTC', quantity: '0.02' },
      received: { asset: 'fiat:USD', quantity: '600.02' },
    },
  ]);
  expect(result.csv).toContain('2026-03-15T03:02:01.123457000Z');
});
it('deduplicates repeated orders across pages and gives independent identical executions distinct IDs', () => {
  const reversed = { ...buy, executions: [first, second] };
  const merged = report(page(sell, buy), page(reversed));
  expect(merged.duplicates).toBe(1);
  expect(merged.csv).toBe(report(page(reversed, sell)).csv);
  const identical = report(
    page({ ...buy, executions: [second, second], filled_asset_quantity: '0.04' }),
  );
  const { events } = importCsv(identical.csv, { accountId: 'rh' });
  expect(events).toHaveLength(2);
  expect(events[0]!.id).not.toBe(events[1]!.id);
});
it('uses raw decimal tokens for JSON numbers and never rounds a mismatch into equality', () => {
  const input = page(buy).replace(/"(0\.\d+)"/g, '$1');
  expect(report(input).csv).toBe(report(page(buy)).csv);
  expect(
    robinhoodHistory([input.replace('0.030000000000000001', '0.030000000000000002')]),
  ).toMatchObject({ error: 'amount' });
});
it.each([
  ['mixed', { account_number: 'different' }],
  ['conflict', { side: 'sell' }],
  ['conflict', { symbol: 'ETH-USD' }],
  ['charges', { fee_charged: '0.01' }],
  ['charges', { tax_withheld_amount: 1 }],
  ['charges', { estimated_fee_remaining: '0.1' }],
  ['order', { commission: '0.05' }],
  ['order', { symbol: 'JPY-USD' }],
  ['order', { symbol: 'BTC-EUR' }],
  ['order', { symbol: '=BAD-USD' }],
  ['order', { id: '=formula' }],
  ['order', { side: 'BUY' }],
  ['amount', { filled_asset_quantity: '0.03' }],
  ['state', { state: 'pending' }],
  ['state', { state: 'open' }],
  ['state', { state: 'failed' }],
  ['state', { executions: [] }],
] as const)('rejects %s without partial CSV for %j', (error, change) => {
  expect(robinhoodHistory([page(buy), page(sell, { ...buy, ...change })])).toEqual({
    error,
    page: 2,
    row: 2,
  });
});
it.each([
  { quantity: '0' },
  { quantity: '-1' },
  { effective_price: '0' },
  { effective_price: '1E6' },
  { effective_price: '1.0000000000000000001' },
  { timestamp: '0000-01-01T00:00:00+09:00' },
  { timestamp: '9999-12-31T23:59:59-08:00' },
  { timestamp: '2026-02-30T00:00:00Z' },
  { timestamp: '2026-03-01 12:00' },
  { timestamp: '2026-03-01T12:00:00+99:00' },
  { fee: '1' },
])('rejects a malformed or ambiguous execution %j', (change) => {
  const result = robinhoodHistory([
    page({ ...buy, executions: [{ ...first, ...change }, second] }),
  ]);
  expect(result).toMatchObject({ page: 1, row: 1 });
  expect(result).not.toHaveProperty('csv');
});
it('rejects unreadable and oversized inputs and empty histories', () => {
  expect(robinhoodHistory([page(buy), 'invalid'])).toEqual({ error: 'page', page: 2 });
  expect(robinhoodHistory([page(canceled)])).toEqual({ error: 'empty' });
  expect(robinhoodHistory([page()])).toEqual({ error: 'empty' });
  expect(robinhoodHistory(Array(101).fill(page()))).toEqual({ error: 'size' });
  expect(robinhoodHistory([' '.repeat(4194305)])).toEqual({ error: 'size' });
});

it('sorts across orders by UTC execution time without changing fill IDs', () => {
  const early = { ...sell, executions: [{ ...second, timestamp: '2026-03-15T03:02:01.123455Z' }] };
  const combined = report(page(buy, early));
  expect(combined.rows.map((f) => f.side)).toEqual(['sell', 'buy', 'buy']);
  expect(combined.csv.split('\r\n').slice(2)).toEqual(report(page(buy)).csv.split('\r\n').slice(1));
});
