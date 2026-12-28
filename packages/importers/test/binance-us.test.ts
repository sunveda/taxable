import { expect, it } from 'vitest';
import { calculate } from '@svdt/tax-engine';
import { us } from '@svdt/rule-packs';
import { importCsv, linkEarlierImportEntries } from '../src';

const header =
  'User_Id,Time,Category,Operation,Order_Id,Transaction_Id,Primary_Asset,Realized_Amount_For_Primary_Asset,Realized_Amount_For_Primary_Asset_In_USD_Value,Base_Asset,Realized_Amount_For_Base_Asset,Realized_Amount_For_Base_Asset_In_USD_Value,Quote_Asset,Realized_Amount_For_Quote_Asset,Realized_Amount_For_Quote_Asset_In_USD_Value,Fee_Asset,Realized_Amount_For_Fee_Asset,Realized_Amount_For_Fee_Asset_In_USD_Value,Payment_Method,Withdrawal_Method,Additional_Note';
const columns = header.split(',');
const buy = [
  'private-user',
  '2025-01-01 03:00:00.019 UTC',
  'Buy',
  'Buy',
  'order-1',
  'fill-1',
  '',
  '',
  '',
  'USD',
  '50',
  '50',
  'BTC',
  '0.000800000000000001',
  '51',
  'USD',
  '0.25',
  '0.25',
  'private-payment',
  '',
  'private-note',
];
function row(changes: Record<number, string> = {}) {
  return buy.map((s, i) => changes[i] ?? s).join(',');
}
function single(operation: string, q: string, id = 'one') {
  return row({
    2: operation,
    3: operation,
    5: id,
    6: 'ETH',
    7: q,
    8: '75',
    9: '',
    10: '',
    11: '',
    12: '',
    13: '',
    14: '',
    15: '',
    16: '',
    17: '',
  });
}
const parse = (...rows: string[]) =>
  importCsv([header, ...rows].join('\n'), { accountId: 'wallet:one' });

it('identifies Binance.US reports and preserves transaction precision without inferring costs from estimates', () => {
  const result = parse(
    row(),
    row({
      2: 'Sell',
      3: 'Sell',
      5: 'fill-2',
      9: 'ETH',
      10: '0.1',
      11: '45',
      12: 'USD',
      13: '48',
      14: '48',
    }),
  );
  expect(result.importer).toMatchObject({
    id: 'binance-us.tax.csv.v1',
    format: { status: 'unverified' },
  });
  expect(result.warnings).toEqual([]);
  expect(result.events).toEqual([
    {
      kind: 'trade',
      accountId: 'wallet:one',
      id: 'binance-us:wallet%3Aone:fill-1',
      timestamp: '2025-01-01T03:00:00.019Z',
      sourceRef: 'line 2',
      sent: { asset: 'fiat:USD', quantity: '50' },
      received: { asset: 'BTC', quantity: '0.000800000000000001' },
      fee: { asset: 'fiat:USD', quantity: '0.25' },
    },
    expect.objectContaining({
      id: 'binance-us:wallet%3Aone:fill-2',
      sent: { asset: 'ETH', quantity: '0.1' },
      received: { asset: 'fiat:USD', quantity: '48' },
    }),
  ]);
  expect(JSON.stringify(result)).not.toContain('private-');
});

it('honors signed swap legs, a separate fee token and distinct fills of one order', () => {
  const trade = row({
    2: 'Spot Trading',
    3: 'Buy',
    9: 'ETH',
    10: '1.200',
    12: 'USDC',
    13: '-2500',
    15: 'BNB',
    16: '-0.003',
  });
  const reverse = row({
    2: 'Spot Trading',
    3: 'Sell',
    5: 'other',
    9: 'ETH',
    10: '-1.200',
    12: 'USDC',
    13: '2510',
    15: 'USDC',
    16: '0',
    17: '0',
  });
  const parsed = parse(trade, reverse);
  expect(parsed.events[0]).toMatchObject({
    kind: 'trade',
    received: { asset: 'ETH', quantity: '1.2' },
    sent: { asset: 'USDC', quantity: '2500' },
    fee: { asset: 'BNB', quantity: '0.003' },
  });
  expect(parsed.events[1]).toMatchObject({ sent: { asset: 'ETH' }, received: { asset: 'USDC' } });
  expect(parsed.events[1]).not.toHaveProperty('fee');
  expect(parse(reverse, trade).events.map((e) => e.id)).toEqual(
    parsed.events.map((e) => e.id).reverse(),
  );
});

it('maps signed primary transfers and named staking rewards without assigning a basis to deposits', () => {
  const res = parse(
    single('Deposit', '0.05'),
    single('Withdrawal', '-0.03', 'out'),
    single('Staking Rewards', '0.0003', 'reward'),
  );
  expect(res.events).toMatchObject([
    { kind: 'external_deposit', received: { asset: 'ETH', quantity: '0.05' } },
    { kind: 'external_withdrawal', sent: { asset: 'ETH', quantity: '0.03' } },
    {
      kind: 'income',
      incomeType: 'staking',
      received: { asset: 'ETH', quantity: '0.0003', value: { currency: 'USD', amount: '75' } },
    },
  ]);
  expect(res.events[0]).not.toHaveProperty('costBasis');
});

it('warns once for assumed UTC and preserves offsets and exact line positions after a preamble', () => {
  const result = importCsv(
    [
      'Report',
      header,
      row({ 1: '2025-01-01 02:00:00' }),
      row({ 1: '2025-01-01 02:00:00', 5: 'two' }),
      row({ 1: '2025-02-29 01:00:00', 5: 'bad' }),
      row({ 1: '2025-03-01 22:00:00-0500', 5: 'offset' }),
    ].join('\r\n'),
    { accountId: 'a' },
  );
  expect(result.events.map((e) => e.timestamp)).toEqual([
    '2025-01-01T02:00:00Z',
    '2025-01-01T02:00:00Z',
    '2025-03-01T22:00:00-05:00',
  ]);
  expect(result.warnings).toMatchObject([
    { line: 5, code: 'invalid_timestamp' },
    { line: null, code: 'assumption' },
  ]);
});

it('accepts a compact primary and quote profile with ID headings and no base columns', () => {
  const keep = [1, 2, 3, 4, 5, 6, 7, 12, 13, 15, 16];
  const values = row({ 6: 'BTC', 7: '1', 12: 'USD', 13: '-100' }).split(',');
  const parsed = importCsv(
    [
      keep.map((i) => columns[i]!.replace('_Id', '_ID')).join(','),
      keep.map((i) => values[i]).join(','),
    ].join('\n'),
    { accountId: 'a' },
  );
  expect(parsed.events).toMatchObject([
    {
      kind: 'trade',
      sent: { asset: 'fiat:USD', quantity: '100' },
      received: { asset: 'BTC', quantity: '1' },
    },
  ]);
});

it('deduplicates repeated transactions and excludes every row on a conflict, including broken duplicates', () => {
  const dup = parse(row(), row(), row({ 5: 'other' }));
  expect(dup.stats).toEqual({ rows: 3, imported: 2, skipped: 1 });
  expect(dup.warnings).toMatchObject([{ line: 3, code: 'assumption' }]);
  for (const conflict of [row({ 13: '1' }), row({ 1: 'bad' }), row() + ',extra']) {
    const rejected = parse(row(), conflict);
    expect(rejected.events).toEqual([]);
    expect(rejected.warnings.map((w) => w.line)).toEqual([2, 3]);
    expect(rejected.priorEventIdsByLine?.get(2)).toEqual([dup.events[0]!.id]);
  }
});

it('rejects duplicate identifier headings and mixed accounts', () => {
  for (const extra of ['Transaction_Id', 'Transaction_ID', 'Time', 'Base_Asset']) {
    expect(() =>
      importCsv([header + ',' + extra, row() + ',extra'].join('\n'), { accountId: 'a' }),
    ).toThrow();
  }
  const mixed = parse(row(), row({ 0: 'another', 5: 'two' }));
  expect(mixed.events).toEqual([]);
  expect(mixed.warnings.map((w) => w.line)).toEqual([2, 3]);
});

it.each([
  row({ 5: '' }),
  row({ 5: 'NULL' }),
  row({ 6: 'ETH', 7: '2' }),
  row({ 6: 'BTC' }),
  row({ 9: 'BTC' }),
  row({ 9: 'BTC', 12: 'ETH' }),
  row({ 9: 'XBT', 12: 'BTC', 10: '-0.1' }),
  row({ 12: 'ETH', 13: '-1' }),
  row({ 10: '-5', 13: '-10' }),
  row({ 2: 'Sell' }),
  row({ 2: 'Unknown' }),
  row({ 3: 'Adjustment' }),
  row({ 3: 'Convert', 2: 'Convert' }),
  row({ 16: '0.1 BNB' }),
  row({ 15: '' }),
  row({ 16: '' }),
  row({ 16: '1e999999' }),
  row({ 13: '-0' }),
  row({ 13: 'NaN' }),
  row({ 16: '0', 17: '2' }),
  row({ 10: '5', 11: 'corrupt' }),
  row({ 12: '-' }),
  row({ 1: '2025-01-01' }),
  row() + ',extra',
  single('Deposit', '-1'),
  single('Withdrawal', '1'),
  single('Distribution', '1'),
  single('Staking Rewards', '-1'),
  single('Deposit', '1')
    .split(',')
    .map((v, i) => (i === 15 ? 'USD' : i === 16 ? '0.1' : v))
    .join(','),
])('quarantines incomplete or ambiguous activity %# without leaking raw cells', (bad) => {
  const result = parse(bad);
  expect(result.events).toEqual([]);
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings[0]?.messageJa).toBeTruthy();
  expect(JSON.stringify(result.warnings)).not.toContain('private-');
});

it('links corrected and excluded transactions by account and fill, never by line alone', async () => {
  const good = parse(row());
  const excluded = parse(row({ 5: 'other' }), row({ 3: 'Adjustment' }));
  const warnings = await linkEarlierImportEntries(excluded, (ids, match) => {
    expect(match).toBe('execution');
    expect(ids).toEqual([good.events[0]!.id]);
    return good.events;
  });
  expect(warnings).toMatchObject([{ line: 3, previousEventIds: [good.events[0]!.id] }]);
});
it('does not discard extra principal amounts in an unfamiliar revision', () => {
  const file = header + ',Third_Asset,Realized_Amount_For_Third_Asset\n' + row() + ',ETH,0.01';
  expect(importCsv(file, { accountId: 'a' }).warnings).toMatchObject([
    { line: 2, code: 'unsupported_type' },
  ]);
});
it('uses each USD trade amount and its fee once through the US calculation pipeline', () => {
  const { events } = parse(
    row({ 1: '2025-02-01 10:00:00Z', 13: '0.001' }),
    row({
      1: '2025-03-01 12:00:00Z',
      2: 'Sell',
      3: 'Sell',
      5: 'other',
      9: 'BTC',
      10: '0.001',
      12: 'USD',
      13: '72',
      14: '72',
    }),
  );
  const result = calculate({ rulePack: us, taxYear: 2025, events });
  expect(result.disposals).toHaveLength(1);
  expect(result.disposals[0]!.costBasis.toFixed()).toBe('50.25');
  expect(result.disposals[0]!.gain.toFixed()).toBe('21.5');
});
