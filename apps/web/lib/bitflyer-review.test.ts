import { expect, it } from 'vitest';
import { allExecutions, matchingExecutionLines } from './bitflyer-review';

const buy = {
  page: 2,
  row: 1,
  side: 'BUY',
  time: '2025-12-31T19:00:00Z',
  gross: '98765432109876543.000000000000000001',
  size: '1',
  commission: '0.000000000000000001',
} as const;
const rows = [
  buy,
  { ...buy, page: 1, side: 'SELL' as const, gross: '1' },
  { ...buy, row: 2, commission: '0' },
  { ...buy, page: 10, gross: '3', commission: '0' },
];
const lines = (opts: Partial<typeof allExecutions>) =>
  matchingExecutionLines(rows, { ...allExecutions, ...opts });

it('retains exact fractional amounts and small charges without floating point conversion', () => {
  expect(lines({ yen: 'fraction' })).toEqual([2, 4]);
  expect(lines({ fee: 'charged' })).toEqual([2, 3]);
  expect(lines({ yen: 'whole', fee: 'zero' })).toEqual([5]);
});

it('intersects source pages, side, fractional yen and commissions', () => {
  expect(lines({ page: '1' })).toEqual([3]);
  expect(lines({ page: '2', side: 'BUY', yen: 'fraction', fee: 'zero' })).toEqual([4]);
  expect(lines({ side: 'SELL', fee: 'zero' })).toEqual([]);
  expect(lines({})).toEqual([2, 3, 4, 5]);
});

it('preserves full CSV positions across filtered pages', () => {
  const source = Array.from({ length: 24 }, (_, i) => ({ ...buy, row: i + 1, page: (i % 2) + 1 }));
  const before = structuredClone(source);
  const chosen = matchingExecutionLines(source, { ...allExecutions, page: '2' });
  expect(chosen.slice(10)).toEqual([23, 25]);
  expect(source).toEqual(before);
});
