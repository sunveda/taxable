import { jp, us } from '@svdt/rule-packs';
import { describe, expect, it } from 'vitest';
import { calculate } from '../src';
import { amt, buy, income, jpy, s, sell, transfer, usd } from './helpers';

/**
 * Regression tests for fix-queue ordering (gap review 2026-10, D1): a missing price used to
 * report zero impact and sink to the bottom of the queue however large it was.
 */
const quote = (asset: string, currency: string, timestamp: string, unitPrice: string) => ({
  asset,
  currency,
  timestamp,
  unitPrice,
  source: 'test',
});

describe('fix queue: missing prices', () => {
  // 0.1 SOL sold with no history: a known $20 negative-balance issue.
  const smallKnownIssue = sell('2025-02-06T15:00:00Z', 'b', amt('0.1', 'SOL'), usd('20'));
  // 100 XYZ airdropped with no price at that time.
  const airdrop = income('2025-04-01T15:00:00Z', 'w', 'airdrop', amt('100', 'XYZ'));

  it('estimates impact from the nearest price and ranks a large missing price first', () => {
    const r = calculate({
      rulePack: us,
      taxYear: 2025,
      events: [smallKnownIssue, airdrop],
      // A week away: too old to value the event, close enough to rank the issue.
      prices: [quote('XYZ', 'USD', '2025-03-25T00:00:00Z', '5')],
    });
    expect(r.issues.map((i) => [i.kind, i.impactKnown, s(i.impact.min), s(i.impact.max)])).toEqual([
      ['missing_price', true, '0', '500'],
      ['negative_balance', true, '-20', '0'],
    ]);
    expect(r.issues[0]!.params['estimate']).toBe('500');
    // The estimate is for ranking only: reported income stays 0 until a real price exists.
    expect(s(r.income[0]!.value)).toBe('0');
  });

  it('ranks an unknown impact below known non-zero issues and above zero-impact ones', () => {
    const r = calculate({
      rulePack: us,
      taxYear: 2025,
      events: [smallKnownIssue, airdrop],
      methods: { default: 'TOTAL_AVERAGE' }, // not allowed in the US → zero-impact issue
    });
    expect(r.issues.map((i) => [i.kind, i.impactKnown])).toEqual([
      ['negative_balance', true],
      ['missing_price', false],
      ['method_not_allowed', true],
      ['method_not_allowed', true],
    ]);
  });

  it('treats an unpriced fee as moving the result either way', () => {
    const r = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: [
        {
          kind: 'fee',
          id: 'gas-1',
          timestamp: '2025-05-01T03:00:00Z',
          accountId: 'x',
          fee: amt('0.01', 'ETH'),
        },
        sell('2025-05-02T03:00:00Z', 'x', amt('1', 'BTC'), jpy('100')),
      ],
      prices: [quote('ETH', 'JPY', '2025-04-01T00:00:00Z', '500000')],
    });
    const missing = r.issues.find((i) => i.kind === 'missing_price')!;
    expect([s(missing.impact.min), s(missing.impact.max), missing.impactKnown]).toEqual([
      '-5000',
      '5000',
      true,
    ]);
  });
});

describe('fix queue: other unknown impacts', () => {
  it('marks crypto sent beyond known holdings as unknown impact', () => {
    const r = calculate({
      rulePack: us,
      taxYear: 2025,
      events: [
        {
          kind: 'external_withdrawal',
          id: 'out-1',
          timestamp: '2025-02-05T15:00:00Z',
          accountId: 'a',
          sent: amt('1', 'ETH'),
        },
      ],
    });
    expect(r.issues.map((i) => [i.kind, i.impactKnown])).toEqual([
      ['negative_balance', false],
      ['unmatched_withdrawal', false],
    ]);
  });
});

describe('fix queue: fees paid in a traded asset', () => {
  it("values a BTC fee on a JPY purchase at the trade's own price, with no missing price", () => {
    const r = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: [
        buy('2025-01-10T01:00:00Z', 'bf', amt('0.1', 'BTC'), jpy('1400000'), amt('0.00015', 'BTC')),
      ],
    });
    expect(r.issues.filter((i) => i.kind === 'missing_price')).toEqual([]);
    // 0.00015 / 0.1 of ¥1,400,000.
    const fee = r.disposals.find((d) => d.kind === 'fee')!;
    expect(s(fee.proceeds)).toBe('2100');
  });

  it('still prefers a value the fee states itself', () => {
    const r = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: [
        buy(
          '2025-01-10T01:00:00Z',
          'bf',
          amt('0.1', 'BTC'),
          jpy('1400000'),
          amt('0.00015', 'BTC', ['2000', 'JPY']),
        ),
      ],
    });
    expect(s(r.disposals.find((d) => d.kind === 'fee')!.proceeds)).toBe('2000');
  });
});

it('identifies the wallet whose basis ran short without attributing a pooled shortage', () => {
  const at = '2025-01-09T12:00:00Z';
  const events = [
    sell(at, 'sale wallet', amt('0.1', 'BTC'), usd('35')),
    transfer(at, 'from & 東京', 'destination', 'ETH', '1.25'),
    {
      id: 'out',
      kind: 'external_withdrawal' as const,
      timestamp: at,
      accountId: 'cold',
      sent: amt('2', 'SOL'),
    },
  ];
  const usResult = calculate({ rulePack: us, taxYear: 2025, events });
  const warnings = usResult.issues.filter((i) => i.kind === 'negative_balance');
  expect(warnings).toHaveLength(3);
  expect(warnings.map((i) => i.params)).toEqual(
    expect.arrayContaining([
      {
        asset: 'BTC',
        shortfall: '0.1',
        accountId: 'sale wallet',
        reason: 'account_basis_shortfall',
      },
      {
        asset: 'ETH',
        shortfall: '1.25',
        accountId: 'from & 東京',
        reason: 'account_basis_shortfall',
      },
      { asset: 'SOL', shortfall: '2', accountId: 'cold', reason: 'account_basis_shortfall' },
    ]),
  );
  expect(s(usResult.disposals[0]!.gain)).toBe('35');
  const pooled = calculate({
    rulePack: jp,
    taxYear: 2025,
    events: [sell(at, 'seller', amt('0.1', 'BTC'), jpy('5000'))],
  });
  expect(pooled.issues.find((i) => i.kind === 'negative_balance')?.params).toEqual({
    asset: 'BTC',
    shortfall: '0.1',
  });
});
