import { it, expect } from 'vitest';
import { bitcoinMatches, spendingPosition } from './bitcoin-search';

it('matches parts of the displayed references, ignoring case for normalized hashes and SegWit', () => {
  expect(bitcoinMatches({ id: 'aa72ef' }, 'A72E')).toBe(true);
  expect(bitcoinMatches({ parentId: 'aacc', spendingId: 'bbdd' }, 'CC')).toBe(true);
  expect(bitcoinMatches({ parentId: 'aacc', spendingId: 'bbdd' }, 'BD')).toBe(true);
  expect(bitcoinMatches({ address: 'bc1qxyz' }, 'QXY')).toBe(true);
  expect(bitcoinMatches({ recipient: 'bc1pqrs' }, 'PQR')).toBe(true);
});
it('preserves case in legacy addresses and treats terms literally', () => {
  const item = { recipient: '1AbCdEf', id: 'aa4211', fee: 'hidden' };
  expect(bitcoinMatches(item, 'AbC')).toBe(true);
  expect(bitcoinMatches(item, 'abc')).toBe(false);
  expect(bitcoinMatches(item, '.*')).toBe(false);
  expect(bitcoinMatches(item, 'hidden')).toBe(false);
  expect(bitcoinMatches({ address: '3Bcd' }, 'bcd')).toBe(false);
});

it('locates the exact spend across page boundaries in the unfiltered history', () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({ id: 'aa' + i }));
  expect(spendingPosition(rows, 'aa')).toBeUndefined();
  expect(spendingPosition(rows, 'aa24')).toEqual({ index: 24, start: 0 });
  expect(spendingPosition(rows, 'aa25')).toEqual({ index: 25, start: 25 });
  expect(spendingPosition(rows, 'aa50')).toEqual({ index: 50, start: 50 });
  expect(spendingPosition(rows, 'aa0')).toEqual({ index: 0, start: 0 });
});
