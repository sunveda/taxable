import { expect, it } from 'vitest';
import { importCsv } from '../src';

// Synthetic ledger exports only. No customer identifiers or balances.
const header = 'txid,refid,time,type,asset,amount,fee';
const parse = (rows: string[], trackStakingPairs = true) =>
  importCsv([header, ...rows].join('\n'), { accountId: 'wallet', trackStakingPairs });

it.each([
  ['-10', '0'],
  ['10', '10'],
  ['10', '11'],
])('keeps a withdrawal and fee when a staking deposit of %s less %s is invalid', (amount, fee) => {
  const result = parse([
    'W,OUT,2025-02-01 10:00:00,withdrawal,DOT,-10,0.02',
    `S,STAKE,2025-02-01 10:01:00,deposit,DOT.S,${amount},${fee}`,
  ]);
  expect(result.events.map((e) => [e.id, e.sourceRef])).toEqual([
    ['kraken:wallet:W', 'lines 2'],
    ['kraken:wallet:W:fee', 'lines 2'],
  ]);
  expect(result.stats).toEqual({ rows: 2, imported: 1, skipped: 0 });
  expect(result.warnings).toMatchObject([{ line: 3, code: 'invalid_number' }]);
  expect(result.stakingPairs).toBeUndefined();
});

it('reports a bad spot deposit and uses the closest valid unstaking candidate instead', () => {
  const result = parse([
    'S,R,2025-02-01 10:00:00,withdrawal,DOT.S,-10,0',
    'BAD,A,2025-02-01 10:00:01,deposit,DOT,10,11',
    'IN,B,2025-02-01 10:00:02,deposit,DOT,10,0',
  ]);
  expect(result.events).toEqual([]);
  expect(result.warnings).toMatchObject([{ line: 3, code: 'invalid_number' }]);
  expect(result.stats).toEqual({ rows: 3, imported: 0, skipped: 2 });
  expect(result.stakingPairs).toEqual([{ direction: 'unstake', spotLine: 4, stakingLine: 2 }]);
});

it('traces each credited pair once by physical line, even when listed backwards with a pending twin', () => {
  const rows = [
    'E,A,2025-02-02 00:00:00,deposit,ETH.S,1,0',
    '',
    ',B,2025-02-01 23:59:59,withdrawal,XETH,-1,0',
    'S,B,2025-02-01 23:59:00,withdrawal,XETH,-1,0',
    'F,C,2025-02-02 00:00:00,deposit,DOT.S,10,0',
  ];
  const result = parse(rows);
  expect(result.importer.format.status).toBe('unverified');
  expect(result.stats).toEqual({ rows: 4, imported: 0, skipped: 4 });
  expect(result.stakingPairs).toEqual([{ direction: 'stake', spotLine: 5, stakingLine: 2 }]);
  expect(parse(rows, false)).not.toHaveProperty('stakingPairs');
});

it('never substitutes a pending twin for a rejected credit or reuses a skipped deposit', () => {
  const result = parse([
    'W,H,2025-02-01 10:00:00,withdrawal,DOT,-10,0',
    ',S,2025-02-01 10:00:01,deposit,DOT.S,10,0',
    'C,S,2025-02-01 10:00:02,deposit,DOT.S,10,10',
    'U,T,2025-02-01 11:00:00,withdrawal,ETH.S,-10,0',
    'V,Q,2025-02-01 11:00:00,withdrawal,ETH.S,-10,0',
    'P,Z,2025-02-01 11:00:01,deposit,XETH,9.8,0.01',
  ]);
  expect(result.events.map((e) => e.id)).toEqual(['kraken:wallet:W']);
  expect(result.stats).toEqual({ rows: 6, imported: 1, skipped: 4 });
  expect(result.warnings).toMatchObject([{ line: 4, code: 'invalid_number' }]);
  expect(result.stakingPairs).toEqual([{ direction: 'unstake', spotLine: 7, stakingLine: 5 }]);
});

it('respects the time and quantity windows and keeps the preview optional', () => {
  const rows = [
    'T,T,2025-01-01 00:00:00,withdrawal,DOT,-10,0',
    'S,S,2025-01-15 00:00:00,deposit,DOT.S,9.8,0',
    'U,U,2025-01-01 00:00:00,withdrawal,ETH,-10,0',
    'V,V,2025-01-15 00:00:01,deposit,ETH.S,10,0',
    'W,W,2025-01-01 00:00:00,withdrawal,BTC,-10,0',
    'X,X,2025-01-01 00:00:01,deposit,BTC.S,9.7999,0',
  ];
  const { stakingPairs, unmatchedStaking, ...ordinary } = parse(rows);
  expect(unmatchedStaking?.map((row) => row.reason)).toEqual(['time', 'quantity']);
  expect(stakingPairs).toEqual([{ direction: 'stake', spotLine: 2, stakingLine: 3 }]);
  expect(ordinary.events.map((e) => e.id)).toEqual(['kraken:wallet:U', 'kraken:wallet:W']);
  expect(ordinary).toEqual(parse(rows, false));
});

it.each([
  ['C,S,broken,deposit,DOT.S,10,0', 'invalid_timestamp'],
  ['C,S,2025-02-01 10:00:02,deposit,DOT.S,?,0', 'invalid_number'],
  ['C,S,2025-02-01 10:00:02,deposit,DOT.S,10,0,extra', 'unrecognized_row'],
])('rejects a malformed credit without using its pending staking twin (%s)', (credit, code) => {
  const result = parse([
    'W,H,2025-02-01 10:00:00,withdrawal,DOT,-10,0.01',
    ',S,2025-02-01 10:00:01,deposit,DOT.S,10,0',
    credit,
  ]);
  expect(result.warnings).toMatchObject([{ line: 4, code }]);
  expect(result.events.map((e) => e.kind)).toEqual(['external_withdrawal', 'fee']);
  expect(result.stakingPairs).toBeUndefined();
  expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 1 });
});

it('suppresses only the matching pending funding row when a withdrawal fee is unreadable', () => {
  const result = parse(
    [
      'C,S,2025-02-01 10:00:02,withdrawal,XETH,-10,broken',
      ',S,2025-02-01 10:00:01,withdrawal,ETH,-10,0',
      ',S,2025-02-01 10:00:01,deposit,ETH,2,0',
      ',S,2025-02-01 10:00:01,withdrawal,DOT,-3,0',
    ],
    false,
  );
  expect(result.events.map((e) => e.sourceRef)).toEqual(['lines 4', 'lines 5']);
  expect(result.warnings.map((w) => w.line)).toEqual([2, 4, 5]);
});

it('never treats fallback row IDs or transaction IDs as shared references', () => {
  const result = parse([
    ',,2025-02-01 10:00:01,deposit,DOT,2,0',
    'C,line2,2025-02-01 10:00:02,deposit,DOT,3,0',
    ',T,2025-02-01 10:00:03,deposit,DOT,4,0',
    'T,,2025-02-01 10:00:04,deposit,DOT,5,0',
  ]);
  expect(result.events).toHaveLength(4);
  expect(result.warnings.map((w) => w.line)).toEqual([2, 4]);
});

it('explains the closest stage reached by each unmatched suffix row without changing imports', () => {
  const rows = [
    'A,A,2025-01-01 00:00:00,deposit,ETH.S,1,0',
    'B,B,2025-01-01 00:00:00,withdrawal,ETH,-2,0',
    'C,C,2025-01-01 00:00:01,withdrawal,ETH.S,-1,0',
    'D,D,2025-01-01 00:00:00,deposit,XETH,1,0',
    'E,E,2025-01-01 00:00:00,deposit,BTC.S,1,0',
    'F,F,2025-01-01 00:00:00,withdrawal,DOT,-10,0',
    'G,G,2025-01-01 00:00:01,deposit,DOT.M,10,0',
    'H,H,2025-01-01 00:00:02,deposit,DOT.S,10,0',
    'I,I,2025-01-16 00:00:00,deposit,DOT.S,10,0',
  ];
  const { stakingPairs, unmatchedStaking, ...normal } = parse(rows);
  expect(stakingPairs).toEqual([{ direction: 'stake', spotLine: 7, stakingLine: 8 }]);
  expect(unmatchedStaking).toEqual([
    { direction: 'stake', stakingLine: 2, reason: 'quantity' },
    { direction: 'unstake', stakingLine: 4, reason: 'time' },
    { direction: 'stake', stakingLine: 6, reason: 'no_spot' },
    { direction: 'stake', stakingLine: 9, reason: 'already_paired' },
    { direction: 'stake', stakingLine: 10, reason: 'time' },
  ]);
  expect(normal).toEqual(parse(rows, false));
});

it('excludes rejected credits and their pending copies from unpaired rows and candidates', () => {
  const result = parse([
    ',A,2025-01-01 00:00:01,deposit,ETH.S,2,0',
    'A,A,2025-01-01 00:00:01,deposit,ETH.S,2,2',
    ',B,2025-01-01 00:00:01,deposit,XETH,2,0',
    'B,B,2025-01-01 00:00:01,deposit,ETH,2,broken',
    'C,C,2025-01-01 00:00:00,withdrawal,ETH.S,-2,0',
  ]);
  expect(result.unmatchedStaking).toEqual([
    { direction: 'unstake', stakingLine: 6, reason: 'no_spot' },
  ]);
  expect(result.stakingPairs).toBeUndefined();
});

it('uses file order to break equal time ties, never consuming a spot entry twice', () => {
  const rows = [
    'W,W,2025-01-01 00:00:00,withdrawal,DOT,-1,0',
    'A,A,2025-01-02 00:00:00,withdrawal,DOT,-1,0',
    'B,B,2025-01-02 00:00:00,withdrawal,DOT,-1,0',
    'C,C,2025-01-03 00:00:00,deposit,DOT.S,1,0',
    'D,D,2025-01-03 00:00:00,deposit,DOT.S,1,0',
    'E,E,2025-01-03 00:00:00,deposit,DOT.S,1,0',
  ];
  const result = parse(rows);
  expect(result.stakingPairs?.map((pair) => pair.spotLine)).toEqual([3, 4, 2]);
  expect(result.unmatchedStaking).toBeUndefined();
});
