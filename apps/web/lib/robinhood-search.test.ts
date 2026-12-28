import { expect, it } from 'vitest';
import { findExecutions } from './robinhood-search';
const order = 'abcdefff-4444-4222-8111-123456789abc';
const other = 'bbbbaaaa-4444-4222-8111-123456789abc';
const rows = Array.from({ length: 31 }, (_, i) => ({
  id: 'rh-' + order + '-' + (i + 1),
  canceled: true,
}));
const another = { id: 'rh-' + other + '-1', canceled: false };
const all = [another, ...rows];

it('finds an order across pages and keeps CSV order and canceled executions', () => {
  expect(findExecutions(all, ' ' + order.toUpperCase() + ' ', false)).toEqual(rows);
  expect(findExecutions(all, '4444-4222', false)).toEqual(all);
  expect(findExecutions(all, '4444-4222', true)).toEqual(rows);
  expect(findExecutions(all, '', true)).toEqual(rows);
  expect(findExecutions(all, other, true)).toEqual([]);
  expect(findExecutions(all, '  ', false)).toEqual(all);
});
it('matches pasted CSV IDs exactly, including the fill number', () => {
  expect(findExecutions(all, rows[0]!.id.toUpperCase(), false)).toEqual([rows[0]]);
  expect(findExecutions(all, rows[30]!.id, false)).toEqual([rows[30]]);
  expect(findExecutions(all, 'rh-' + order + '-32', false)).toEqual([]);
  expect(findExecutions(all, '.*', false)).toEqual([]);
  expect(all).toEqual([another, ...rows]);
});
