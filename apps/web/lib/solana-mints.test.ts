import { expect, it } from 'vitest';
import { mintActivity, mintKey } from './solana-mints';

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
