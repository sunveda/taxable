import { expect, it } from 'vitest';
import { importCsv } from '../src';
import { bitflyerExecutions } from '../src/bitflyer-executions';

const buy = {
  id: 91,
  child_order_id: 'JOR20251231-220000-100001',
  child_order_acceptance_id: 'JRF20251231-220000-100001',
  side: 'BUY',
  price: 17000001,
  size: 0.001,
  commission: 1e-8,
  exec_date: '2025-12-31T22:01:02.1234567',
};
const sell = {
  ...buy,
  id: 92,
  side: 'SELL',
  price: 18000000,
  commission: 0,
  exec_date: '2026-01-02T00:00:00',
};
const page = (...rows: unknown[]) => JSON.stringify(rows);
const read = (...texts: string[]) => bitflyerExecutions(texts, 'BTC', '+09:00');

it('round trips buys, sells, exact gross values, account-scoped IDs and base fees through canonical CSV', () => {
  const result = read(page(sell), page(buy));
  if ('error' in result) throw Error(result.error);
  expect(result.fractions).toBe(1);
  expect(result.csv).toContain('2025-12-31T22:01:02.1234567+09:00');
  expect(result.rows[0]).toMatchObject({ page: 2, row: 1, side: 'BUY' });
  expect(JSON.stringify(result)).not.toMatch(/JOR|JRF|child_order/);
  expect(result.totals).toEqual([
    { side: 'BUY', count: 1, size: '0.001', gross: '17000.001', commission: '0.00000001' },
    { side: 'SELL', count: 1, size: '0.001', gross: '18000', commission: '0' },
  ]);
  const res = importCsv(result.csv, { accountId: 'one' });
  expect(res.warnings).toEqual([]);
  expect(res.importer.id).toBe('svdt.canonical.v1');
  expect(res.events).toMatchObject([
    {
      kind: 'trade',
      id: 'canonical:one:bitflyer:BTC_JPY:91',
      sent: { asset: 'fiat:JPY', quantity: '17000.001' },
      received: { asset: 'BTC', quantity: '0.001' },
      fee: { asset: 'BTC', quantity: '0.00000001' },
    },
    {
      kind: 'trade',
      sent: { asset: 'BTC', quantity: '0.001' },
      received: { asset: 'fiat:JPY', quantity: '18000' },
    },
  ]);
  expect(Date.parse(res.events[0]!.timestamp)).toBe(Date.parse('2025-12-31T13:01:02.123Z'));
  expect(res.events[1]).not.toHaveProperty('fee');
  expect(importCsv(result.csv, { accountId: 'two' }).events[0]?.id).not.toBe(res.events[0]!.id);
});
it('orders split fills by full fractional time and execution ID regardless of page order', () => {
  const first = { ...buy, id: 93, exec_date: buy.exec_date.slice(0, -1) + '6' };
  const instant = { ...buy, id: 95, exec_date: buy.exec_date.slice(0, 19) };
  const tie = { ...buy, id: 90 };
  const result = read(page(buy, instant), page(tie, first));
  if ('error' in result) throw Error(result.error);
  expect(result.rows.map((r) => [r.page, r.row])).toEqual([
    [1, 2],
    [2, 2],
    [2, 1],
    [1, 1],
  ]);
  expect(result.totals[0]).toMatchObject({
    count: 4,
    commission: '0.00000004',
    gross: '68000.004',
  });
  expect(read(page(first, tie, instant, buy))).toMatchObject({ csv: result.csv });
});
it('rejects overlapping or contradictory pages and reports both positions', () => {
  for (const other of [buy, { ...buy, price: 2 }])
    expect(read(page(sell, buy), page(other))).toEqual({
      error: 'duplicate',
      page: 2,
      row: 1,
      first: { page: 1, row: 2 },
    });
});
it('requires a supported pair and explicit date interpretation', () => {
  expect(bitflyerExecutions([page(buy)], 'FX_BTC' as 'BTC', 'Z')).toEqual({ error: 'selection' });
  expect(bitflyerExecutions([page(buy)], 'BTC', '' as 'Z')).toEqual({ error: 'selection' });
  for (const exec_date of [
    '2026-02-29T10:10:10',
    buy.exec_date + 'Z',
    buy.exec_date + '+08:00',
    'yesterday',
  ])
    expect(read(page({ ...buy, exec_date }))).toMatchObject({ error: 'date' });
  const res = bitflyerExecutions([page({ ...buy, exec_date: buy.exec_date + 'Z' })], 'ETH', 'Z');
  if ('error' in res) throw Error(res.error);
  expect(res.csv).toContain('bitflyer:ETH_JPY:91');
});
it('rejects unknown fields, public executions, bad orders and unsafe numbers without echoing data', () => {
  for (const patch of [
    { access_key: 'private' },
    { sfd: 0 },
    { side: 'HOLD' },
    { id: 0 },
    { id: 0.5 },
    { child_order_id: '=cmd' },
    { child_order_acceptance_id: null },
    { commission: null },
    { commission: buy.size },
    { price: '3' },
    { size: 0 },
    { price: 0 },
  ]) {
    const result = read(page({ ...buy, ...patch }));
    expect(result).toMatchObject({ error: expect.any(String), page: 1, row: 1 });
    expect(JSON.stringify(result)).not.toContain('private');
  }
  for (const input of [
    '[',
    '{}',
    page(buy).replace('"id":91', '"id":91,"\\u0069d":93'),
    page(buy).replace('0.001', '0.00100000000000000001'),
    page({ ...buy, commission: -0.0001 }),
  ])
    expect(read(input)).toMatchObject({ error: 'page' });
});
it('bounds file count and bytes, and stops on errors instead of returning partial results', () => {
  expect(read()).toEqual({ error: 'files' });
  expect(read('[]')).toEqual({ error: 'empty' });
  expect(read(...Array<string>(101).fill('[]'))).toEqual({ error: 'files' });
  expect(read(page(buy), 'あ'.repeat(1500000))).toEqual({ error: 'files' });
  expect(read(page(buy), '[null]')).toEqual({ error: 'record', page: 2, row: 1 });
});
