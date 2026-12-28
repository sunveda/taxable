import { it, expect } from 'vitest';
import { etherMatches, receiptPreview, solanaMatches } from './wallet-search';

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
