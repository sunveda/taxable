import { jp, us } from '@svdt/rule-packs';
import { expect, it } from 'vitest';
import { calculate } from '../src';
import { amt, buy, income, sell, transfer, usd } from './helpers';

const day = '2025-03-02T12:00:00Z';
const quote = {
  asset: 'ETH',
  currency: 'USD',
  unitPrice: '9.00005',
  timestamp: day,
  source: 'test desk',
};

it('keeps the selected quote across split lots and explains a fee valued from the trade', () => {
  const swap = sell(day, 'wallet', amt('2', 'BTC'), amt('4', 'ETH'), amt('0.1', 'BTC'));
  const rows = calculate({
    rulePack: us,
    taxYear: 2025,
    prices: [quote],
    events: [
      buy('2025-01-01T00:00:00Z', 'wallet', amt('1', 'BTC'), usd('2')),
      buy('2025-02-01T00:00:00Z', 'wallet', amt('2', 'BTC'), usd('6')),
      swap,
    ],
  }).disposals;
  const selected = { kind: 'price_quote', asset: 'ETH', quote };
  const implied = { kind: 'trade_implied', from: selected };
  expect(rows.filter((d) => d.kind === 'swap')).toHaveLength(2);
  for (const d of rows.filter((d) => d.kind === 'swap')) {
    expect(d.proceeds.toFixed()).toBe('18.0001');
    expect(d.proceedsSource).toEqual(selected);
    expect(d.sellingCostsSource).toEqual(implied);
  }
  const fee = rows.find((d) => d.kind === 'fee')!;
  expect(fee.proceeds.toFixed()).toBe('1.80001');
  expect(fee.proceedsSource).toEqual(implied);
  expect(fee.sellingCostsSource).toBeUndefined();
});

it('identifies the FX pair, ignores stale estimates, and distinguishes an explicit zero from a missing price', () => {
  const fx = { ...quote, asset: 'fiat:EUR', unitPrice: '1.23456' };
  const stale = { ...quote, timestamp: '2025-02-01T00:00:00Z' };
  const records = calculate({
    rulePack: us,
    taxYear: 2025,
    prices: [fx, stale],
    events: [
      income(day, 'wallet', 'staking', amt('2', 'ABC', ['8', 'EUR'])),
      income(day, 'wallet', 'staking', amt('1', 'ETH')),
      income(day, 'wallet', 'staking', amt('1', 'ETH', ['0', 'USD'])),
    ],
  }).income;
  expect(records.map((i) => [i.value.toFixed(), i.valueSource])).toEqual([
    ['9.87648', { kind: 'converted_event_value', asset: 'ABC', quote: fx }],
    ['0', { kind: 'missing_price' }],
    ['0', { kind: 'event_value', asset: 'ETH' }],
  ]);
  const fork = calculate({
    rulePack: jp,
    taxYear: 2025,
    events: [income(day, 'wallet', 'hard_fork', amt('1', 'ABC'))],
  });
  expect(fork.income[0]?.valueSource).toEqual({ kind: 'non_taxable' });
});

it('reports the winning correction and restores the original source after undo', () => {
  const reward = income(day, 'wallet', 'staking', amt('2', 'ETH'));
  const withdrawal = {
    kind: 'external_withdrawal' as const,
    id: 'out',
    timestamp: day,
    accountId: 'wallet',
    sent: amt('1', 'ETH'),
  };
  const correction = {
    id: 'price',
    author: 'owner',
    eventId: reward.id,
    createdAt: day,
    action: { type: 'set_unit_price' as const, asset: 'ETH', unitPrice: '0' },
  };
  const input = { rulePack: us, taxYear: 2025, prices: [quote], events: [reward, withdrawal] };
  const result = calculate({
    ...input,
    overrides: [
      correction,
      {
        id: 'spent',
        author: 'owner',
        eventId: 'out',
        createdAt: day,
        action: { type: 'classify_withdrawal', as: 'spent', proceeds: '0' },
      },
    ],
  });
  expect(result.income[0]?.valueSource).toEqual({
    kind: 'unit_price_override',
    asset: 'ETH',
    unitPrice: '0',
    overrideId: 'price',
  });
  expect(result.disposals[0]?.proceedsSource).toEqual({
    kind: 'stated_proceeds',
    overrideId: 'spent',
  });
  expect(
    calculate({
      ...input,
      overrides: [
        correction,
        {
          id: 'undo',
          author: 'owner',
          eventId: reward.id,
          createdAt: day,
          action: { type: 'revoke', overrideId: 'price' },
        },
      ],
    }).income[0]?.valueSource,
  ).toEqual({ kind: 'price_quote', asset: 'ETH', quote });
});

it('exports only the five documented quote fields from enriched provider rows', () => {
  const fx = { ...quote, asset: 'fiat:EUR' };
  const input = [quote, fx].map((row) => ({ ...row, providerRow: 'synthetic-internal-reference' }));
  const records = calculate({
    rulePack: us,
    taxYear: 2025,
    prices: input,
    events: [
      income(day, 'wallet', 'staking', amt('2', 'ETH')),
      income(day, 'wallet', 'staking', amt('2', 'ABC', ['8', 'EUR'])),
    ],
  }).income;
  expect(records.map((record) => record.valueSource)).toEqual([
    { kind: 'price_quote', asset: 'ETH', quote },
    { kind: 'converted_event_value', asset: 'ABC', quote: fx },
  ]);
});

it('keeps the same quote for a fee disposal and expense, including exact price corrections', () => {
  const move = transfer(day, 'wallet', 'cold', 'BTC', '1', amt('0.02', 'ETH'));
  const rate = { ...quote, currency: 'JPY', unitPrice: '3456.789' };
  const input = { rulePack: jp, taxYear: 2025, events: [move], prices: [rate] };
  const result = calculate(input);
  const expense = result.expenses[0]!;
  expect(expense.value.toFixed()).toBe('69.13578');
  expect(expense.valueSource).toEqual({ kind: 'price_quote', asset: 'ETH', quote: rate });
  expect(expense.valueSource).toEqual(
    result.disposals.find((d) => d.kind === 'fee')?.proceedsSource,
  );
  const fixed = calculate({
    ...input,
    overrides: [
      {
        id: 'change',
        author: 'owner',
        eventId: move.id,
        createdAt: day,
        action: { type: 'set_unit_price', asset: 'ETH', unitPrice: '0' },
      },
    ],
  });
  expect(fixed.expenses[0]?.valueSource).toEqual({
    kind: 'unit_price_override',
    asset: 'ETH',
    unitPrice: '0',
    overrideId: 'change',
  });
  expect(fixed.expenses[0]?.value.toFixed()).toBe('0');
});
it('separates an unpriced expense from zero, fiat and converted fees', () => {
  const fx = { ...quote, currency: 'JPY', asset: 'fiat:USD', unitPrice: '150' };
  const result = calculate({
    rulePack: jp,
    taxYear: 2025,
    prices: [fx],
    events: [
      amt('1', 'ETH'),
      amt('1', 'ETH', ['0', 'JPY']),
      amt('2', 'fiat:JPY'),
      amt('1', 'SOL', ['3', 'USD']),
    ].map((fee) => transfer(day, 'wallet', 'cold', 'BTC', '1', fee)),
  });
  expect(result.expenses.map((e) => [e.value.toFixed(), e.valueSource])).toEqual([
    ['0', { kind: 'missing_price' }],
    ['0', { kind: 'event_value', asset: 'ETH' }],
    ['2', { kind: 'report_currency', asset: 'fiat:JPY' }],
    ['450', { kind: 'converted_event_value', asset: 'SOL', quote: fx }],
  ]);
});
