import type { LedgerEvent } from '@svdt/domain';
import { us } from '@svdt/rule-packs';
import { describe, expect, it } from 'vitest';
import { calculateWithTransfers, type Override, type OverrideAction } from '../src';
import { amt, buy, sell, usd } from './helpers';

const events: LedgerEvent[] = [
  buy('2025-01-01T12:00:00Z', 'exchange', amt('1', 'BTC'), usd('100')),
  {
    kind: 'external_withdrawal',
    id: 'w',
    accountId: 'exchange',
    timestamp: '2025-04-01T09:00:00Z',
    sent: amt('1', 'BTC'),
  },
  {
    kind: 'external_deposit',
    id: 'd',
    accountId: 'wallet',
    timestamp: '2025-04-01T10:00:00Z',
    received: amt('0.99', 'BTC'),
  },
  sell('2025-06-01T12:00:00Z', 'wallet', amt('0.99', 'BTC'), usd('250')),
];
const correction = (id: string, eventId: string, action: OverrideAction): Override => ({
  id,
  eventId,
  action,
  createdAt: '2025-12-01T00:00:00Z',
  author: 'owner',
});
const run = (overrides: Override[]) =>
  calculateWithTransfers({ rulePack: us, taxYear: 2025, events, overrides });

describe('source corrections and automatic transfers', () => {
  it('keeps user-entered deposit basis until revoked, preserving the destination sale and its holding period', () => {
    const basis = correction('basis', 'd', {
      type: 'set_cost_basis',
      costBasis: '180',
      acquiredAt: '2023-01-05T12:00:00Z',
    });
    const original = run([basis]);
    expect(original.transferMatches).toEqual([]);
    const sale = original.disposals.find((d) => d.kind === 'sale')!;
    expect([sale.costBasis.toFixed(), sale.gain.toFixed(), sale.term]).toEqual([
      '180',
      '70',
      'long',
    ]);
    const revoked = run([basis, correction('undo', 'd', { type: 'revoke', overrideId: 'basis' })]);
    expect(revoked.transferMatches).toHaveLength(1);
    expect(revoked.overrides.map((o) => o.status)).toEqual(['revoked', 'applied']);
    const matchedSale = revoked.disposals.find((d) => d.kind === 'sale')!;
    expect([matchedSale.costBasis.toFixed(), matchedSale.gain.toFixed(), matchedSale.term]).toEqual(
      ['99', '151', 'short'],
    );
  });

  it('honors both source and transfer fee prices, and reports source validation errors on a matched leg', () => {
    const own = correction('owned', 'w', { type: 'classify_withdrawal', as: 'own_wallet' });
    const rawPrice = correction('quote', 'w', {
      type: 'set_unit_price',
      asset: 'BTC',
      unitPrice: '300',
    });
    const invalid = correction('bad', 'd', {
      type: 'set_cost_basis',
      costBasis: '40',
      acquiredAt: '2026-03-31T00:00:00Z',
    });
    const transferPrice = correction('fee', 'transfer:w>d', {
      type: 'set_unit_price',
      asset: 'BTC',
      unitPrice: '400',
    });
    const history = [own, rawPrice, invalid, transferPrice];
    const applied = run(history);
    expect(applied.transferMatches).toEqual([
      { withdrawalId: 'w', depositId: 'd', transferId: 'transfer:w>d' },
    ]);
    expect(applied.disposals.find((d) => d.kind === 'fee')!.proceeds.toFixed()).toBe('4');
    expect(applied.issues).toMatchObject([{ kind: 'invalid_override', eventIds: ['d'] }]);
    expect(applied.overrides.map((o) => o.status)).toEqual([
      'applied',
      'applied',
      'not_applicable',
      'applied',
    ]);
    const revoked = run([
      ...history,
      correction('undo', 'transfer:w>d', { type: 'revoke', overrideId: 'fee' }),
    ]);
    expect(revoked.disposals.find((d) => d.kind === 'fee')!.proceeds.toFixed()).toBe('3');
    const noMatch = run([
      ...history,
      correction('spent', 'w', { type: 'classify_withdrawal', as: 'spent', proceeds: '500' }),
    ]);
    expect(noMatch.transferMatches).toEqual([]);
    expect(noMatch.overrides.map((o) => o.status)).toEqual([
      'superseded',
      'applied',
      'not_applicable',
      'event_not_found',
      'applied',
    ]);
  });
});
