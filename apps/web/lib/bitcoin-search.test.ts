import { it, expect } from 'vitest';
import { bitcoinMatches } from './bitcoin-search';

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
