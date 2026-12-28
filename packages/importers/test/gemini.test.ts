import { expect, it } from 'vitest';
import { calculate } from '@svdt/tax-engine';
import { us } from '@svdt/rule-packs';
import { importCsv, linkEarlierImportEntries } from '../src';

const columns = [
  'Date',
  'Time (UTC)',
  'Type',
  'Symbol',
  'Specification',
  'USD Amount USD',
  'Fee (USD) USD',
  'USD Balance USD',
  'BTC Amount BTC',
  'Fee (BTC) BTC',
  'ETH Amount ETH',
  'Fee (ETH) ETH',
  'Trade ID',
  'Order ID',
  'Tx Hash',
  'Deposit Tx Output',
  'Withdrawal Tx Output',
  'API Session',
  'Trading Fee Rate (bps)',
];
const header = columns.join(',');
const fill = [
  '2025-01-03',
  '08:10:20.014',
  'Buy',
  'BTCUSD',
  'Exchange',
  '"($1,234.56)"',
  '($1.12)',
  '9999.00',
  '0.01 BTC',
  '',
  '0',
  '0',
  '9912345678901234567',
  '777',
  '',
  '',
  '',
  'private-source',
  '50',
];
function row(changes: Record<number, string> = {}) {
  return fill.map((cell, i) => changes[i] ?? cell).join(',');
}
const sale = row({ 0: '2025-03-05', 2: 'Sell', 5: '$1500', 6: '-3.05', 8: '(0.01 BTC)', 12: '2' });
const parse = (...rows: string[]) =>
  importCsv([header, ...rows].join('\r\n'), { accountId: 'test:wallet' });

it('detects worksheet CSV after preamble and keeps precise UTC times, amounts and long IDs', () => {
  const result = importCsv('Export\n' + header + '\n' + row({ 8: '0.010000000000000001 BTC' }), {
    accountId: 'test:wallet',
  });
  expect(result.importer).toMatchObject({
    id: 'gemini.exchange.csv.v1',
    format: { status: 'unverified' },
  });
  expect(result.events).toEqual([
    {
      id: 'gemini:test%3Awallet:fill:9912345678901234567',
      timestamp: '2025-01-03T08:10:20.014Z',
      accountId: 'test:wallet',
      sourceRef: 'line 3',
      kind: 'trade',
      sent: { asset: 'fiat:USD', quantity: '1234.56' },
      received: { asset: 'BTC', quantity: '0.010000000000000001' },
      fee: { asset: 'fiat:USD', quantity: '1.12' },
    },
  ]);
  expect(result.warnings).toEqual([]);
});
it('counts fills instead of orders and uses each fee exactly once in the US calculation', () => {
  const result = parse(row(), sale, sale);
  expect(result.stats).toEqual({ rows: 3, imported: 2, skipped: 1 });
  expect(result.warnings).toMatchObject([{ code: 'assumption', line: 4 }]);
  const { disposals } = calculate({ events: result.events, rulePack: us, taxYear: 2025 });
  expect(disposals).toHaveLength(1);
  expect(disposals[0]!.costBasis.toFixed()).toBe('1235.68');
  expect(disposals[0]!.gain.toFixed()).toBe('261.27');
});
it('uses the symbol and signs for a crypto pair independently of column order', () => {
  const line = row({ 3: 'ETHBTC', 5: '', 6: '', 8: '-0.25', 9: '-0.00002 BTC', 10: '3 ETH' });
  const reversed = [header, line].map((s) => s.split(',').reverse().join(',')).join('\n');
  const { events } = importCsv(reversed, { accountId: 'a', importerId: 'gemini.exchange.csv.v1' });
  expect(events).toMatchObject([
    {
      kind: 'trade',
      sent: { asset: 'BTC', quantity: '0.25' },
      received: { asset: 'ETH', quantity: '3' },
      fee: { asset: 'BTC', quantity: '0.00002' },
    },
  ]);
});
const transfer = {
  2: 'Credit',
  3: 'BTC',
  4: 'Deposit',
  5: '',
  6: '',
  8: '0.8',
  12: '',
  13: '',
  14: 'abcd0123456789abcdef',
  15: '0',
};
it('distinguishes separate outputs and directions of a transfer without assigning a purchase price', () => {
  const result = parse(
    row(transfer),
    row({ ...transfer, 15: '1' }),
    row({ ...transfer, 2: 'Debit', 4: 'Withdrawal', 8: '-0.8', 15: '', 16: '0' }),
  );
  expect(new Set(result.events.map((e) => e.id)).size).toBe(3);
  expect(result.events.map((e) => e.kind)).toEqual([
    'external_deposit',
    'external_deposit',
    'external_withdrawal',
  ]);
  expect(result.events[0]).toMatchObject({ received: { asset: 'BTC', quantity: '0.8' } });
  expect(JSON.stringify(result.events)).not.toContain('value');
});
it.each([
  { 0: '2025-02-29' },
  { 0: '01/02/2025' },
  { 1: '24:22' },
  { 1: '10:01:12+09:00' },
  { 1: '08:44 PM' },
  { 2: 'Sell' },
  { 2: 'Refund' },
  { 3: 'ETHUSD' },
  { 3: 'USDBTC' },
  { 4: 'Reversal' },
  { 5: '1234.56' },
  { 5: '1,234' },
  { 5: '"($1,23.45)"' },
  { 6: '1.12' },
  { 6: '(-1.12)' },
  { 6: '-1.12 BTC' },
  { 8: '0.01 ETH' },
  { 8: '0.01 USD' },
  { 8: '$0.01' },
  { 8: '0' },
  { 8: '-0.01' },
  { 8: '1E+2' },
  { 8: '=10+1' },
  { 9: '-0.001' },
  { 10: '0.2' },
  { 11: 'abc' },
  { 12: '' },
  { 12: '9.91234E+18' },
  { ...transfer, 8: '-0.01' },
  { ...transfer, 4: 'Earn Interest' },
  { ...transfer, 4: 'Staking Reward' },
  { ...transfer, 9: '-0.01' },
  { ...transfer, 14: '' },
  { ...transfer, 15: '2.5' },
  { ...transfer, 3: 'ETH' },
])('withholds invalid, ambiguous or unsupported record %#', (changes) => {
  const result = parse(row(changes));
  expect(result.events).toEqual([]);
  expect(result.warnings).toHaveLength(1);
  expect(result.warnings[0]?.messageJa).toBeTruthy();
  expect(result.warnings[0]?.line).toBe(2);
  expect(JSON.stringify(result.warnings)).not.toContain('private-source');
});
it('holds all conflicting copies, including extra fields and malformed dates, and links past executions', async () => {
  const good = parse(row());
  for (const bad of [row({ 6: '-2' }), row({ 0: '2024-02-31' }), row() + ',trailing']) {
    const result = parse(sale, row(), bad);
    expect(result.events).toHaveLength(1);
    expect(result.warnings.map((w) => w.line)).toEqual([3, 4]);
    const linked = await linkEarlierImportEntries(result, (ids, match) => {
      expect(match).toBe('execution');
      expect(ids).toEqual([good.events[0]!.id]);
      return good.events;
    });
    expect(linked.map((w) => w.previousEventIds)).toEqual([
      [good.events[0]!.id],
      [good.events[0]!.id],
    ]);
  }
});
it('does not silently lose columns or misread unsupported additional amounts', () => {
  for (const key of ['Fee (BTC) BTC', 'Trade ID', 'USD Amount USD']) {
    expect(() => importCsv(header + ',' + key + '\n' + row() + ',0', { accountId: 'x' })).toThrow(
      /Duplicate/,
    );
  }
  for (const file of [
    header.replace('Fee (USD) USD', 'Fee USD') + '\n' + row(),
    header + ',Third Amount\n' + row() + ',1',
    header.replace('Fee (USD) USD', '') + '\n' + row(),
  ]) {
    expect(importCsv(file, { accountId: 'x' }).events).toEqual([]);
  }
});
