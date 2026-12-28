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
it('maps each chronological execution back to all original array positions without changing CSV bytes', () => {
  const reversed = { ...buy, executions: [first, second] };
  const merged = report(page(sell, buy, reversed), page(), page(reversed, buy));
  const [early, late] = merged.rows.filter((r) => r.id.startsWith('rh-' + buy.id));
  expect(merged.origins[early!.id]).toEqual({
    source: { page: 1, row: 2, execution: 2 },
    repeats: [
      { page: 1, row: 3, execution: 1 },
      { page: 3, row: 1, execution: 1 },
      { page: 3, row: 2, execution: 2 },
    ],
  });
  expect(merged.origins[late!.id]).toEqual({
    source: { page: 1, row: 2, execution: 1 },
    repeats: [
      { page: 1, row: 3, execution: 2 },
      { page: 3, row: 1, execution: 2 },
      { page: 3, row: 2, execution: 1 },
    ],
  });
  expect(merged.origins[merged.rows.find((r) => r.canceled)!.id]).toEqual({
    source: { page: 1, row: 1, execution: 1 },
    repeats: [],
  });
  const unique = report(page(reversed, sell));
  expect(merged.csv).toBe(unique.csv);
  expect(merged.rows).toEqual(unique.rows);
  expect(Object.keys(merged.origins).sort()).toEqual(merged.rows.map((r) => r.id).sort());
  expect(JSON.stringify(merged)).not.toContain('private');
});
it('retains distinct original positions for identical fills across duplicate copies', () => {
  const same = { ...buy, executions: [second, second], filled_asset_quantity: '0.04' };
  const { rows, origins } = report(page(same), page(same));
  expect(
    rows.map((r) => [origins[r.id]!.source.execution, origins[r.id]!.repeats[0]?.execution]),
  ).toEqual([
    [1, 1],
    [2, 2],
  ]);
});
it.each([
  [buy, '0.030000000000000002', 'below'],
  [buy, '0.03', 'above'],
  [sell, '0', 'above'],
  [canceled, '0.01', 'below'],
] as const)(
  'reports only the number of fills and direction of a valid quantity mismatch (%#)',
  (order, quantity, sum) => {
    expect(
      robinhoodHistory([page(buy), page(sell, { ...order, filled_asset_quantity: quantity })]),
    ).toEqual({
      error: 'amount',
      page: 2,
      row: 2,
      mismatch: { count: order.executions.length, sum },
    });
  },
);
it.each([{ quantity: '0' }, { quantity: '0.0000000000000000001' }, { effective_price: 'bad' }])(
  'does not infer a total from invalid fills (%#)',
  (fields) => {
    expect(
      robinhoodHistory([page({ ...buy, executions: [second, { ...first, ...fields }] })]),
    ).toEqual({ error: 'amount', page: 1, row: 1 });
  },
);
it('uses raw decimal tokens for JSON numbers and never rounds a mismatch into equality', () => {
  const input = page(buy).replace(/"(0\.\d+)"/g, '$1');
  expect(report(input).csv).toBe(report(page(buy)).csv);
  expect(
    robinhoodHistory([input.replace('0.030000000000000001', '0.030000000000000002')]),
  ).toMatchObject({ error: 'amount', mismatch: { count: 2, sum: 'below' } });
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
  ['amount', { filled_asset_quantity: 'invalid' }],
  ['state', { state: 'pending' }],
  ['state', { state: 'open' }],
  ['state', { state: 'failed' }],
  ['state', { executions: [] }],
] as const)('rejects %s without partial CSV for %j', (error, change) => {
  expect(robinhoodHistory([page(buy), page(sell, { ...buy, ...change })])).toEqual({
    error,
    page: 2,
    row: 2,
    ...(error === 'conflict' && {
      first: { page: 1, row: 1 },
      difference: { fields: ['side' in change ? 'side' : 'asset'] },
    }),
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

it('reconciles each asset and side against the exact exported fills in stable order', () => {
  const eth = { ...sell, id: '44444444-2222-4333-8444-555555555555', symbol: 'ETH-USD' };
  const extra = {
    ...buy,
    id: '55555555-2222-4333-8444-555555555555',
    executions: [second],
    filled_asset_quantity: '0.02',
  };
  const a = page(eth, sell, canceled, buy),
    b = page(extra, buy);
  const { groups, csv, rows } = report(a, b);
  expect(groups).toEqual(report(b, a).groups);
  expect(groups.map(({ rows, ...g }) => ({ ...g, count: rows.length }))).toEqual([
    {
      asset: 'BTC',
      side: 'buy',
      orders: 2,
      canceledWithFills: 0,
      quantity: '0.050000000000000001',
      usd: '1500.04000000000003',
      count: 3,
    },
    {
      asset: 'BTC',
      side: 'sell',
      orders: 1,
      canceledWithFills: 1,
      quantity: '0.02',
      usd: '600.02',
      count: 1,
    },
    {
      asset: 'ETH',
      side: 'sell',
      orders: 1,
      canceledWithFills: 1,
      quantity: '0.02',
      usd: '600.02',
      count: 1,
    },
  ]);
  for (const g of groups) {
    expect(g.rows).toEqual(rows.filter((r) => r.asset === g.asset && r.side === g.side));
    for (const r of g.rows) expect(csv).toContain(',' + r.id + '\r\n');
  }
  expect(groups[1]!.rows[0]!.canceled).toBe(true);
  expect(JSON.stringify(groups)).not.toContain('private');
});
it('retains the smallest fractional USD digit alongside a 36-digit product', () => {
  const large = '999999999999999999',
    small = '0.000000000000000001';
  const make = (q: string) => ({ ...first, quantity: q, effective_price: q });
  const a = { ...buy, filled_asset_quantity: large, executions: [make(large)] };
  const b = { ...buy, id: sell.id, filled_asset_quantity: small, executions: [make(small)] };
  const [g] = report(page(a, b)).groups;
  expect(g?.quantity).toBe(large + '.000000000000000001');
  expect(g?.usd).toBe('999999999999999998000000000000000001.' + '0'.repeat(35) + '1');
});

it('traces repeats within and across files, including unfilled orders and empty pages', () => {
  const a = page(canceled, buy, buy),
    b = page(sell, canceled),
    c = page({ ...buy, executions: [first, second] }, sell);
  const result = report(a, page(), b, c);
  expect(result.pages).toEqual([
    {
      page: 1,
      orders: 3,
      executions: 2,
      unfilled: 1,
      repeats: [{ row: 3, first: { page: 1, row: 2 } }],
    },
    { page: 2, orders: 0, executions: 0, unfilled: 0, repeats: [] },
    {
      page: 3,
      orders: 2,
      executions: 1,
      unfilled: 0,
      repeats: [{ row: 2, first: { page: 1, row: 1 } }],
    },
    {
      page: 4,
      orders: 2,
      executions: 0,
      unfilled: 0,
      repeats: [
        { row: 1, first: { page: 1, row: 2 } },
        { row: 2, first: { page: 3, row: 1 } },
      ],
    },
  ]);
  expect(result.csv).toEqual(report(c, b, a).csv);
  expect(result.pages.reduce((n, p) => n + p.executions, 0)).toBe(result.rows.length);
  expect(result.pages.reduce((n, p) => n + p.repeats.length, 0)).toBe(result.duplicates);
  expect(JSON.stringify(result.pages)).not.toMatch(/private|11111111/);
});
it('locates both conflicting copies after an exact repeat and withholds the report', () => {
  expect(robinhoodHistory([page(sell, buy), page(buy), page({ ...buy, side: 'sell' })])).toEqual({
    error: 'conflict',
    difference: { fields: ['side'] },
    page: 3,
    row: 1,
    first: { page: 1, row: 2 },
  });
});

it('explains the first normalized mismatch with both original fill positions and no raw values', () => {
  const changed = {
    ...buy,
    state: 'canceled',
    side: 'sell',
    symbol: 'ETH-USD',
    filled_asset_quantity: '0.06',
    executions: [
      {
        ...first,
        quantity: '0.04',
        effective_price: '99999',
        timestamp: '2026-03-15T03:02:01.123456001Z',
      },
      second,
    ],
  };
  expect(robinhoodHistory([page(sell, buy), page(buy, changed)])).toEqual({
    error: 'conflict',
    page: 2,
    row: 2,
    first: { page: 1, row: 2 },
    difference: {
      fields: ['asset', 'side', 'state'],
      fill: { sequence: 1, first: 2, other: 1, fields: ['time', 'price', 'quantity'] },
    },
  });
});
it.each([true, false])('handles a missing trailing fill on either side (%s)', (firstLonger) => {
  const short = { ...buy, executions: [first], filled_asset_quantity: first.quantity };
  const result = robinhoodHistory([page(firstLonger ? buy : short, firstLonger ? short : buy)]);
  expect(result).toEqual({
    error: 'conflict',
    page: 1,
    row: 2,
    first: { page: 1, row: 1 },
    difference: {
      fields: ['count'],
      fill: {
        sequence: 2,
        first: firstLonger ? 1 : null,
        other: firstLonger ? null : 1,
        fields: [],
      },
    },
  });
});
it('compares normalized instants and decimals before identifying a conflicting execution', () => {
  const normalized = {
    ...second,
    timestamp: '2026-03-15T03:02:01.123457000Z',
    effective_price: '30001.000',
  };
  expect(report(page(buy, { ...buy, executions: [first, normalized] })).duplicates).toBe(1);
  const conflict = robinhoodHistory([
    page(buy, { ...buy, executions: [first, { ...normalized, effective_price: '30001.01' }] }),
  ]);
  expect(conflict).toEqual({
    error: 'conflict',
    page: 1,
    row: 2,
    first: { page: 1, row: 1 },
    difference: {
      fields: [],
      fill: { sequence: 2, first: 1, other: 2, fields: ['price'] },
    },
  });
});
