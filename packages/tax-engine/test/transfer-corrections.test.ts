import { incomeTypes, type LedgerEvent } from '@svdt/domain';
import { jp, us } from '@svdt/rule-packs';
import { describe, expect, it } from 'vitest';
import { calculate, calculateWithTransfers, type Override, type OverrideAction } from '../src';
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

describe('classifying a source deposit as income', () => {
  const mining = correction('mined', 'd', {
    type: 'classify_deposit_income',
    incomeType: 'mining',
  });
  const price = correction('price', 'd', {
    type: 'set_unit_price',
    asset: 'BTC',
    unitPrice: '200',
  });
  const basis = correction('basis', 'd', {
    type: 'set_cost_basis',
    costBasis: '70',
    acquiredAt: '2023-01-01T00:00:00Z',
  });

  it('uses the original deposit and valuation before matching, and carries receipt value into sale basis', () => {
    for (const history of [
      [basis, mining, price],
      [basis, price, mining],
    ]) {
      const result = run(history);
      expect(result.transferMatches).toEqual([]);
      expect(result.income).toMatchObject([
        { eventId: 'd', accountId: 'wallet', incomeType: 'mining', ruleRefs: ['us.income.mining'] },
      ]);
      expect(result.income[0]!.value.toFixed()).toBe('198');
      const sale = result.disposals.find((d) => d.kind === 'sale')!;
      expect([sale.costBasis.toFixed(), sale.gain.toFixed(), sale.term]).toEqual([
        '198',
        '52',
        'short',
      ]);
      expect(result.overrides.find((o) => o.overrideId === 'basis')?.status).toBe('superseded');
    }
    const unpriced = run([mining]);
    expect(unpriced.issues).toContainEqual(
      expect.objectContaining({ kind: 'missing_price', eventIds: ['d'] }),
    );
    expect(events[2]?.kind).toBe('external_deposit');
  });
  it.each([us, jp])('matches a native income receipt for all categories in $id', (rulePack) => {
    const source = {
      kind: 'external_deposit' as const,
      id: 'receipt',
      accountId: 'wallet',
      timestamp: '2025-05-01T06:00:00Z',
      received: amt('2', 'BTC', ['240', rulePack.reportingCurrency]),
      sourceRef: 'line 11',
    };
    for (const incomeType of incomeTypes) {
      const opts = { rulePack, taxYear: 2025 };
      const expected = calculateWithTransfers({
        ...opts,
        events: [{ ...source, kind: 'income', incomeType }],
      });
      const actual = calculateWithTransfers({
        ...opts,
        events: [source],
        overrides: [
          correction('choose', 'receipt', { type: 'classify_deposit_income', incomeType }),
        ],
      });
      expect(actual.income).toEqual(expected.income);
      expect(actual.lots).toEqual(expected.lots);
      expect(actual.summary).toEqual(expected.summary);
    }
  });

  it('restores the preceding treatment when a classification or a replacement basis is revoked', () => {
    const undo = (target: string) =>
      correction('undo-' + target, 'd', { type: 'revoke', overrideId: target });
    const revised = run([mining, price, basis]);
    expect(revised.income).toEqual([]);
    expect(revised.disposals.find((d) => d.kind === 'sale')!.costBasis.toFixed()).toBe('70');
    expect(run([mining, price, basis, undo('basis')]).income[0]!.value.toFixed()).toBe('198');
    const restored = run([mining, price, basis, undo('basis'), undo('mined')]);
    expect(restored.transferMatches).toHaveLength(1);
    expect(restored.income).toEqual([]);
  });
  it('rejects income actions on outgoing events and unsupported categories without displacing valid corrections', () => {
    const invalid = run([
      mining,
      { ...mining, id: 'wrongKind', eventId: 'w' },
      {
        ...mining,
        id: 'unknown',
        action: {
          type: 'classify_deposit_income',
          incomeType: 'unknown',
        } as unknown as OverrideAction,
      },
    ]);
    expect(invalid.overrides.map((o) => o.status)).toEqual([
      'applied',
      'not_applicable',
      'not_applicable',
    ]);
  });
});

describe('reviewing an unsolicited receipt', () => {
  const spam = correction('spam', 'd', { type: 'exclude_spam_receipt', asset: 'BTC' });
  const undo = correction('undo', 'd', { type: 'revoke', overrideId: spam.id });

  it('excludes the reviewed leg before automatic transfer matching and restores the original match', () => {
    const marked = run([spam]);
    expect(marked.transferMatches).toEqual([]);
    expect(marked.issues.some((i) => i.eventIds.includes('d'))).toBe(false);
    expect(marked.overrides).toMatchObject([{ status: 'applied', excludedAsSpam: true }]);
    expect(run([spam, undo]).transferMatches).toEqual(run([]).transferMatches);
  });

  it.each([us, jp])(
    'keeps the raw receipt and restores prior treatment and price in $id',
    (pack) => {
      const source = events[2]!;
      const opts = { rulePack: pack, taxYear: 2025, events: [source] };
      const income = correction('income', 'd', {
        type: 'classify_deposit_income',
        incomeType: 'airdrop',
      });
      const price = correction('price', 'd', {
        type: 'set_unit_price',
        asset: 'BTC',
        unitPrice: '100',
      });
      const baseline = calculate({ ...opts, overrides: [income, price] });
      expect(baseline.income).toHaveLength(1);
      for (const history of [
        [income, price, spam],
        [income, spam, price],
      ]) {
        const marked = calculate({ ...opts, overrides: history });
        expect(marked.lots).toEqual([]);
        expect(marked.holdings).toEqual([]);
        expect(marked.income).toEqual([]);
        expect(marked.issues).toEqual([]);
        expect(marked.overrides.filter((o) => o.status === 'applied')).toMatchObject([
          { overrideId: 'spam', excludedAsSpam: true },
        ]);
        const restored = calculate({ ...opts, overrides: [...history, undo] });
        expect(restored.income).toEqual(baseline.income);
        expect(restored.lots).toEqual(baseline.lots);
      }
      expect(calculate({ ...opts, overrides: [spam, income, price] }).income).toEqual(
        baseline.income,
      );
      expect(source.kind).toBe('external_deposit');
    },
  );

  it('keeps another receipt of the same token in the report', () => {
    const receipt = {
      kind: 'income' as const,
      id: 'd',
      accountId: 'wallet',
      timestamp: '2025-04-01T10:00:00Z',
      incomeType: 'airdrop' as const,
      received: amt('1', 'BTC', ['100', 'USD']),
    };
    const other = { ...receipt, id: 'other' };
    const opts = { rulePack: us, taxYear: 2025 };
    const expected = calculate({ ...opts, events: [other] });
    const marked = calculate({ ...opts, events: [receipt, other], overrides: [spam] });
    expect(marked.income).toEqual(expected.income);
    expect(marked.lots).toEqual(expected.lots);
    expect(marked.holdings).toEqual(expected.holdings);
  });

  it('refuses a changed asset, a fiat receipt and an outgoing event without hiding them', () => {
    const price = correction('price', 'd', {
      type: 'set_unit_price',
      asset: 'BTC',
      unitPrice: '100',
    });
    const changed = run([
      price,
      correction('oldSpam', 'd', { type: 'exclude_spam_receipt', asset: 'ETH' }),
      { ...spam, id: 'withdrawal', eventId: 'w' },
    ]);
    expect(changed.overrides.map((o) => o.status)).toEqual([
      'applied',
      'not_applicable',
      'not_applicable',
    ]);
    expect(changed.transferMatches).toHaveLength(1);
    const fiat = {
      kind: 'income' as const,
      id: 'd',
      accountId: 'wallet',
      timestamp: '2025-04-01T10:00:00Z',
      incomeType: 'airdrop' as const,
      received: usd('100'),
    };
    const result = calculate({
      rulePack: us,
      taxYear: 2025,
      events: [fiat],
      overrides: [
        correction('bad', 'd', { type: 'exclude_spam_receipt', asset: fiat.received.asset }),
      ],
    });
    expect(result.overrides).toMatchObject([{ status: 'not_applicable' }]);
  });
});
