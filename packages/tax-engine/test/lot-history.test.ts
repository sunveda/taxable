import { expect, it } from 'vitest';
import { us } from '@svdt/rule-packs';
import { calculate, traceLotHistory } from '../src';
import { amt, buy, sell, transfer, usd } from './helpers';

it('traces each portion of a sale through both wallet transfers to its own purchase', () => {
  const result = calculate({
    rulePack: us,
    taxYear: 2026,
    events: [
      buy('2026-01-01T00:00:00Z', 'a', amt('1', 'BTC'), usd('200')),
      buy('2026-01-02T00:00:00Z', 'a', amt('1', 'BTC'), usd('400')),
      transfer('2026-02-01T00:00:00Z', 'a', 'b', 'BTC', '1.5'),
      transfer('2026-03-01T00:00:00Z', 'b', 'c', 'BTC', '1.25'),
      sell('2026-04-01T00:00:00Z', 'c', amt('1.1', 'BTC'), usd('660')),
    ],
  });
  const paths = result.disposals.map((d) => {
    const { trail, complete } = traceLotHistory(result.lots, d.lotId);
    expect(complete).toBe(true);
    expect(trail.map((l) => l.accountId)).toEqual(['a', 'b', 'c']);
    return [d.costBasis.toFixed(), ...trail.map((l) => l.costBasis.toFixed())];
  });
  expect(paths).toEqual([
    ['200', '200', '200', '200'],
    ['40', '400', '200', '100'],
  ]);
});

it('stops at a missing, ambiguous or repeated parent and preserves the known steps', () => {
  const tip = { id: 'opaque/>#&', parentLotId: 'parent' };
  const parent = { id: 'parent', parentLotId: null };
  expect(traceLotHistory([tip], tip.id)).toEqual({ trail: [tip], complete: false });
  expect(traceLotHistory([tip, parent, parent], tip.id)).toEqual({ trail: [tip], complete: false });
  const repeated = { ...parent, parentLotId: tip.id };
  expect(traceLotHistory([tip, repeated], tip.id)).toEqual({
    trail: [repeated, tip],
    complete: false,
  });
  expect(traceLotHistory([tip], null)).toEqual({ trail: [], complete: true });
});
