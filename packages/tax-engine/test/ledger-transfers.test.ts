import { type LedgerEvent } from '@svdt/domain';
import { us } from '@svdt/rule-packs';
import { expect, it } from 'vitest';
import { calculate, matchLedgerTransfers, type Override, type OverrideAction } from '../src';
import { amt, buy, sell, usd } from './helpers';

const ledger: LedgerEvent[] = [
  buy('2025-01-01T10:00:00Z', 'desk', amt('1', 'BTC'), usd('100')),
  {
    kind: 'external_withdrawal',
    id: 'w',
    accountId: 'desk',
    timestamp: '2025-02-01T10:00:00Z',
    sent: amt('1', 'BTC'),
  },
  {
    kind: 'external_deposit',
    id: 'd',
    accountId: 'safe',
    timestamp: '2025-02-01T11:00:00Z',
    received: amt('0.99', 'BTC'),
  },
  sell('2025-03-01T12:00:00Z', 'safe', amt('0.99', 'BTC'), usd('250')),
];
const edit = (id: string, eventId: string, action: OverrideAction): Override => ({
  id,
  eventId,
  action,
  author: 'test',
  createdAt: '2025-06-15T00:00:00Z',
});
function replay(overrides: Override[]) {
  const { events, matches, matchedSources } = matchLedgerTransfers(ledger, overrides, 'USD');
  return {
    matches,
    ...calculate({ events, matchedSources, overrides, rulePack: us, taxYear: 2025 }),
  };
}
const spend = edit('spent', 'w', { type: 'classify_withdrawal', as: 'spent', proceeds: '0' });
const own = edit('own', 'w', { type: 'classify_withdrawal', as: 'own_wallet' });
const basis = edit('basis', 'd', {
  type: 'set_cost_basis',
  costBasis: '180',
  acquiredAt: '2022-01-01T00:00:00Z',
});
const invalid = edit('bad', 'd', {
  type: 'set_cost_basis',
  costBasis: '20',
  acquiredAt: '2025-02-02T11:00:00Z',
});

it('keeps the original acquisition until undo and never books both the deposit and transfer', () => {
  const saved = JSON.stringify(ledger);
  const result = replay([basis, invalid]);
  expect(result.matches).toEqual([]);
  expect(result.disposals.find((row) => row.kind === 'sale')).toMatchObject({ term: 'long' });
  expect(result.disposals.find((row) => row.kind === 'sale')?.gain.toFixed()).toBe('70');
  expect(result.overrides.map((o) => o.status)).toEqual(['applied', 'not_applicable']);
  const restored = replay([
    basis,
    invalid,
    edit('undo', 'd', { type: 'revoke', overrideId: 'basis' }),
  ]);
  expect(restored.matches).toHaveLength(1);
  expect(restored.overrides.map((o) => o.status)).toEqual(['revoked', 'not_applicable', 'applied']);
  expect(restored.issues.filter((i) => i.kind === 'invalid_override')).toMatchObject([
    { eventIds: ['d'] },
  ]);
  expect(restored.disposals.find((row) => row.kind === 'sale')?.gain.toFixed()).toBe('151');
  expect(restored.disposals.find((row) => row.kind === 'sale')?.term).toBe('short');
  expect(JSON.stringify(ledger)).toBe(saved);
});

it('resolves same-time choices in insertion order, including zero proceeds and a superseding own-wallet decision', () => {
  const a = replay([spend, own]);
  expect(a.matches).toHaveLength(1);
  expect(a.overrides.map((o) => o.status)).toEqual(['superseded', 'applied']);
  expect(a.issues.some((i) => i.kind === 'orphaned_override')).toBe(false);
  for (const changes of [
    [own, spend],
    [spend, own, edit('undo', 'w', { type: 'revoke', overrideId: 'own' })],
  ]) {
    const b = replay(changes);
    expect(b.matches).toEqual([]);
    expect(b.disposals.find((d) => d.kind === 'spend')?.proceeds.toFixed()).toBe('0');
  }
});

it('keeps a corrected zero basis out of matching and tries the next eligible candidate', () => {
  const other: LedgerEvent = {
    kind: 'external_deposit',
    id: 'other',
    accountId: 'third',
    timestamp: '2025-02-01T12:00:00Z',
    received: amt('0.99', 'BTC'),
  };
  const correction = edit('zero', 'd', { type: 'set_cost_basis', costBasis: '0', currency: 'JPY' });
  const events = [...ledger, other];
  expect(matchLedgerTransfers(events, [correction], 'USD').matches).toMatchObject([
    { depositId: 'd' },
  ]);
  expect(matchLedgerTransfers(events, [correction], 'JPY').matches).toMatchObject([
    { depositId: 'other' },
  ]);
  const global = edit('global', 'w', { type: 'classify_withdrawal', as: 'spent', currency: 'JPY' });
  expect(matchLedgerTransfers(events, [global], 'USD').matches).toEqual([]);
});

it('keeps a source quote distinct from the price on a transfer fee through undo', () => {
  const raw = edit('raw', 'w', { type: 'set_unit_price', asset: 'BTC', unitPrice: '300' });
  const fee = edit('fee', 'transfer:w>d', {
    type: 'set_unit_price',
    asset: 'BTC',
    unitPrice: '400',
  });
  const withFee = replay([raw, fee]);
  expect(withFee.disposals.find((d) => d.kind === 'fee')?.proceeds.toFixed()).toBe('4');
  expect(withFee.overrides.map((o) => o.status)).toEqual(['event_not_found', 'applied']);
  const withdrawn = replay([raw, fee, edit('undo', 'w', { type: 'revoke', overrideId: 'raw' })]);
  expect(withdrawn.overrides.map((o) => o.status)).toEqual(['revoked', 'applied', 'applied']);
  expect(withdrawn.issues.some((i) => i.kind === 'orphaned_override')).toBe(false);
  expect(withdrawn.disposals.find((d) => d.kind === 'fee')?.proceeds.toFixed()).toBe('4');
});
