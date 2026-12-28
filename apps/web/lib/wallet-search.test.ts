import { it, expect } from 'vitest';
import {
  reviewCounts,
  matchesReview,
  etherMatches,
  receiptPreview,
  solanaMatches,
} from './wallet-search';

it('finds hashes, counterparties and token contracts with mixed Ethereum case', () => {
  const row = {
    hash: '0xaBC001',
    counterparty: '0xA1B2C3',
    receipt: { movements: [{ asset: '1:0xCDEF' }] },
    fee: '777',
  };
  for (const term of [' ABC0 ', 'a1b2', '0xcdeF', '   '])
    expect(etherMatches(row, term)).toBe(true);
  for (const term of ['.*', '777', '010x']) expect(etherMatches(row, term)).toBe(false);
  expect(etherMatches({ hash: '0xa', counterparty: '' }, '0xb')).toBe(false);
});
it('surfaces late contract matches without mutating receipt or export order', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f', 'fa'].map((asset) => ({ asset }));
  const original = items.slice();
  expect(receiptPreview(items, ' F ').map((m) => m.asset)).toEqual(['f', 'fa', 'a', 'b', 'c']);
  expect(receiptPreview(items, '')).toEqual(original.slice(0, 5));
  expect(receiptPreview(items, 'unknown')).toEqual(original.slice(0, 5));
  expect(items).toEqual(original);
});
it('preserves case for Solana signatures, token accounts and mints', () => {
  const row = {
    signature: 'Zzxy',
    tokenBalances: { accounts: [{ account: 'ABcd', mint: 'QqRs', program: 'Hidden' }] },
    slot: '777',
  };
  for (const term of ['Zzx', ' ABc ', 'qRs', '']) expect(solanaMatches(row, term)).toBe(true);
  for (const term of ['zzxy', 'abCD', 'QQRS', 'Hidden', '777', '.*', 'yA'])
    expect(solanaMatches(row, term)).toBe(false);
  expect(solanaMatches({ signature: 'test' }, 'xyz')).toBe(false);
});

it('combines review reasons with reference search without losing full counts or changing order', () => {
  const entries = [
    { hash: '0xAA01', counterparty: 'one', reason: 'failed' },
    { hash: '0xAA02', counterparty: 'one' },
    { hash: '0xAA03', counterparty: 'two', reason: 'interaction' },
    { hash: '0xBB04', counterparty: 'two', reason: 'failed' },
  ];
  const select = (only: boolean, reason: string, query: string) =>
    entries
      .filter((e) => matchesReview(e, only, reason) && etherMatches(e, query))
      .map((e) => e.hash);
  expect(select(true, 'failed', 'aa')).toEqual(['0xAA01']);
  expect(select(true, 'interaction', 'one')).toEqual([]);
  expect(select(true, '', 'aa')).toEqual(['0xAA01', '0xAA03']);
  expect(select(false, 'failed', 'one')).toEqual(['0xAA01', '0xAA02']);
  expect([...reviewCounts(entries)]).toEqual([
    ['failed', 2],
    ['interaction', 1],
  ]);
});
it('ignores unflagged rows and keeps case-sensitive Solana matches scoped to their reason', () => {
  const entries = [
    { signature: 'aBc', reason: 'version' },
    { signature: 'Abc', reason: 'version' },
    { signature: 'aBC', reason: 'activity' },
  ];
  expect(
    entries.filter((e) => matchesReview(e, true, 'version') && solanaMatches(e, 'aB')),
  ).toEqual([entries[0]]);
  expect(reviewCounts([]).size).toBe(0);
  expect(matchesReview({}, true, '')).toBe(false);
});
