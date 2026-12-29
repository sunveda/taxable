import { expect, it } from 'vitest';
import { changeCounts, matchesToken, mintActivity, mintKey } from './solana-mints';

const token = { mint: 'Ab', program: 'Prog', decimals: 6 };
const account = (name: string, deltaRaw: string) => ({ ...token, account: name, deltaRaw });
const id = mintKey(token);

it('counts signatures once and keeps both directions and zero even beyond safe integers', () => {
  const entries = [
    {
      signature: 'a',
      tokenBalances: {
        incomplete: false,
        accounts: [
          account('one', '18446744073709551615'),
          account('two', '-18446744073709551615'),
          account('three', '0'),
        ],
      },
    },
    {
      signature: 'b',
      tokenBalances: {
        incomplete: true,
        accounts: [account('one', '1'), { ...token, account: 'two', afterRaw: '42' }],
      },
    },
  ];
  const snapshot = JSON.stringify(entries);
  const groups = mintActivity(entries);
  expect(groups.size).toBe(1);
  expect(groups.get(id)).toEqual({
    ...token,
    signatures: new Set(['a', 'b']),
    increases: 18446744073709551616n,
    decreases: 18446744073709551615n,
    paired: 4,
    unchanged: 1,
    unpaired: 1,
  });
  expect(JSON.stringify(entries)).toBe(snapshot);
});

it('isolates exact case, programs and precision even within one transaction', () => {
  const groups = mintActivity([
    {
      signature: 'a',
      tokenBalances: {
        incomplete: false,
        accounts: [
          account('one', '1'),
          { ...account('two', '2'), mint: 'ab' },
          { ...account('three', '3'), program: 'prog' },
          { ...account('four', '4'), decimals: 0 },
        ],
      },
    },
    {
      signature: 'b',
      tokenBalances: { incomplete: false, accounts: [{ ...account('one', '-1'), mint: 'ab' }] },
    },
  ]);
  expect(groups.size).toBe(4);
  expect(groups.get(id)?.signatures).toEqual(new Set(['a']));
  expect(groups.get(mintKey({ ...token, mint: 'ab' }))?.signatures).toEqual(new Set(['a', 'b']));
  expect(groups.get(mintKey({ ...token, decimals: 0 }))?.increases).toBe(4n);
  expect(groups.get(mintKey({ ...token, program: 'prog' }))?.increases).toBe(3n);
});

it('retains one-sided records without interpreting them as zero or counting suppressed balances', () => {
  const groups = mintActivity([
    { signature: 'a' },
    { signature: 'b', tokenBalances: { incomplete: true, accounts: [] } },
    {
      signature: 'c',
      tokenBalances: {
        incomplete: true,
        accounts: [
          { ...token, account: 'one', beforeRaw: '0' },
          { ...token, account: 'two', afterRaw: '2' },
        ],
      },
    },
  ]);
  expect(groups.size).toBe(1);
  expect(groups.get(id)).toMatchObject({
    signatures: new Set(['c']),
    paired: 0,
    unchanged: 0,
    unpaired: 2,
  });
});

it('counts each signature once per outcome and separates a reported zero from a missing side', () => {
  const accounts = [
    account('first', '0'),
    account('second', '0'),
    account('third', '1'),
    account('fourth', '-1'),
    { ...token, account: 'fifth', beforeRaw: '0' },
    { ...token, account: 'sixth', afterRaw: '0' },
    { ...account('seventh', '1'), program: 'another' },
  ];
  const entries = [
    { signature: 'A', tokenBalances: { incomplete: true, accounts } },
    {
      signature: 'B',
      tokenBalances: {
        incomplete: false,
        accounts: [{ ...account('one', '1'), program: 'another' }],
      },
    },
    { signature: 'C', tokenBalances: { incomplete: true, accounts: [] } },
    { signature: 'D' },
  ];
  expect(changeCounts(entries, id)).toEqual({
    unchanged: 1,
    increase: 1,
    decrease: 1,
    beforeOnly: 1,
    afterOnly: 1,
  });
  expect(changeCounts(entries, '').increase).toBe(2);
  expect(changeCounts(entries, 'missing')).toEqual({
    unchanged: 0,
    increase: 0,
    decrease: 0,
    beforeOnly: 0,
    afterOnly: 0,
  });
});

it('requires the mint, change and account search to match the same balance record', () => {
  const records = [
    account('first', '-2'),
    account('second', '4'),
    { ...token, account: 'third', afterRaw: '0' },
    { ...account('fourth', '-4'), mint: 'ab' },
  ];
  const find = (query: string, change: string, mint = id) =>
    records.filter((a) => matchesToken(a, 'Signature', query, mint, change)).map((a) => a.account);
  expect(find(' second ', 'decrease')).toEqual([]);
  expect(find('fourth', 'decrease')).toEqual([]);
  expect(find('Sig', 'decrease', '')).toEqual(['first', 'fourth']);
  expect(find('Ab', 'increase')).toEqual(['second']);
  expect(find('ab', 'increase')).toEqual([]);
  expect(find('third', 'afterOnly')).toEqual(['third']);
  expect(find('third', 'beforeOnly')).toEqual([]);
  expect(find('third', 'unchanged')).toEqual([]);
  expect(find('Signature', '')).toEqual(['first', 'second', 'third']);
});
