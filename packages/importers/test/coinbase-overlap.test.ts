import { expect, it } from 'vitest';
import { coinbaseFills } from '../src/coinbase-fills';
import { compareHistory } from '../src/coinbase-overlap';

const fill = {
  entry_id: 'e1',
  trade_id: 't1',
  order_id: 'o1',
  user_id: 'secret-user',
  retail_portfolio_id: 'secret-portfolio',
  side: 'BUY',
  product_id: 'BTC-USD',
  trade_type: 'FILL',
  trade_time: '2026-01-02T00:00:00.123456789Z',
  price: '30000',
  size: '0.010000000000000001',
  size_in_quote: false,
  commission: '0.1',
};
const page = JSON.stringify({ fills: [fill, { ...fill, entry_id: 'e2', trade_id: 't2' }] });
const data = coinbaseFills([page, page]);
if ('error' in data) throw Error(data.error);
const header =
  'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal,Fees and/or Spread,Notes';
const row =
  '2026-01-02T09:00:00.999+09:00,Advanced Trade Buy,XBT,0.020000000000000002,USD,600.00000000000006,0.2,secret';
const check = (...rows: string[]) => compareHistory(data, [header, ...rows].join('\n'));

it('compares split executions once, across offsets and ticker aliases, without leaking source text', () => {
  const original = data.csv;
  const result = compareHistory(data, ['"secret\naccount"', header, row].join('\r\n'))!;
  expect(result.counts).toEqual({ equal: 1, fees: 0, amounts: 0 });
  expect(result.samples).toEqual([{ match: 'equal', position: { page: 1, row: 1 }, line: 4 }]);
  expect(result.report.split('\r\n').slice(1)).toEqual([
    '1,equal,fill,1,1,',
    '1,equal,fill,1,2,',
    '1,equal,history,,,4',
    '',
  ]);
  expect(JSON.stringify(result)).not.toMatch(/secret|XBT|BTC|2026|600/);
  expect(data.csv).toBe(original);
});
it('distinguishes small quantity differences, repeated rows and uncertain fees', () => {
  expect(check(row.replace('0002,', '0003,'))?.counts.amounts).toBe(1);
  expect(check(row, row)?.report).toContain('1,amounts,history,,,3');
  for (const fee of ['', '0.1999999999999999999'])
    expect(check(row.replace(',0.2,', ',' + fee + ','))?.counts.fees).toBe(1);
  const half = row
    .replace('0.020000000000000002', '0.010000000000000001')
    .replace('600.00000000000006', '300.00000000000003')
    .replace(',0.2,', ',0.1,');
  expect(check(half, half)?.counts.equal).toBe(1);
});
it('separates time, side and asset, counting unsupported rows as omissions', () => {
  expect(
    check(
      row.replace('Buy', 'Sell'),
      row.replace('XBT', 'ETH'),
      row.replace(':00.999', ':01.000'),
      row.replace('USD', 'JPY'),
      row.replace('Advanced Trade Buy', 'Convert'),
      row.replace('600.', '1e300,'),
      row.replace('USD,600.00000000000006', 'USD,600 EUR'),
      row.replace('2026-01-02', '2026-02-30'),
    ),
  ).toMatchObject({ compared: 3, omitted: 5, samples: [] });
});
it('requires a usable history with unambiguous columns and a bounded explicit subtotal', () => {
  for (const text of [
    'bad',
    header,
    header + ',Asset\n' + row,
    header + ',' + 'x,'.repeat(100) + '\n' + row,
  ])
    expect(compareHistory(data, text)).toBeNull();
  for (const value of ['', '0', '1e-10000', '1e10000', '1e-41', '1e40'])
    expect(check(row.replace('600.00000000000006', value))).toMatchObject({
      compared: 0,
      omitted: 1,
      samples: [],
    });
});

it('reports only physical lines and fixed reasons including all-omitted histories', () => {
  const bad = row.replace('2026-01-02', '2026-02-30');
  const result = check(
    bad.replace('secret', '"secret\n=unsafe"'),
    row.replace('XBT', 'USD'),
    bad,
    row.replace('Buy', 'Other'),
    row.replace('USD', 'JPY'),
    row.replace(',0.2,', ',bad,'),
    row.replace('600.00000000000006', '0'),
    row.replace('0.020000000000000002', '0'),
    row.replace('600.00000000000006', '1e40'),
    row + ',unexpected',
    row.replace('600.00000000000006', '500 EUR'),
  )!;
  expect(result.compared).toBe(0);
  expect(result.omitted).toBe(11);
  expect(result.omissions[0]).toEqual({ reason: 'time', first: 2, count: 2 });
  expect(result.omissionReport).toBe(
    'history_line,reason\r\n2,time\r\n4,asset\r\n5,time\r\n6,type\r\n7,quote\r\n8,fee\r\n9,subtotal\r\n10,quantity\r\n11,range\r\n12,extra\r\n13,units\r\n',
  );
  expect(JSON.stringify(result)).not.toMatch(/secret|unsafe|XBT|unexpected/);
  expect(check(row)?.omissionReport).toBe('');
  expect(check(bad, row)?.counts.equal).toBe(1);
});
