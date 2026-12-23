import { dec, sum } from '@svdt/domain';
import fc from 'fast-check';
import { jp, us } from '@svdt/rule-packs';
import { expect, it } from 'vitest';
import {
  calculate,
  IdentificationError,
  type CalculationInput,
  type SpecificIdentification,
} from '../src';
import { amt, buy, sell, transfer, usd } from './helpers';

const old = buy('2023-02-01T15:00:00Z', 'wallet', amt('2', 'BTC'), usd('10'));
const recent = buy('2025-01-02T15:00:00Z', 'wallet', amt('2', 'BTC'), usd('40'));
const sale = sell('2025-01-03T15:00:00Z', 'wallet', amt('1', 'BTC'), usd('30'));
const next = sell('2025-02-03T15:00:00Z', 'wallet', amt('1', 'BTC'), usd('30'));
const choice: SpecificIdentification = {
  eventId: sale.id,
  accountId: 'wallet',
  asset: 'BTC',
  reference: 'order-101',
  lots: [
    { lotId: recent.id + '#0', quantity: '0.75' },
    { lotId: old.id + '#0', quantity: '0.25' },
  ],
};
const input: CalculationInput = {
  rulePack: us,
  taxYear: 2025,
  events: [next, sale, recent, old],
  specificIdentifications: [choice],
};
const pick = (lotId: string, quantity = '1') => ({ ...choice, lots: [{ lotId, quantity }] });

it.each(['FIFO', 'LIFO', 'HIFO'] as const)(
  'allocates part of two lots before resuming %s, keeping proceeds and term per lot',
  (method) => {
    const settings = { ...input, methods: { default: method } };
    const original = JSON.stringify(settings);
    const r = calculate(settings);
    expect(
      r.disposals.map((d) => [
        d.lotId,
        d.quantity.toFixed(),
        d.proceeds.toFixed(),
        d.costBasis.toFixed(),
        d.gain.toFixed(),
        d.term,
      ]),
    ).toEqual([
      [recent.id + '#0', '0.75', '22.5', '15', '7.5', 'short'],
      [old.id + '#0', '0.25', '7.5', '1.25', '6.25', 'long'],
      method === 'FIFO'
        ? [old.id + '#0', '1', '30', '5', '25', 'long']
        : [recent.id + '#0', '1', '30', '20', '10', 'short'],
    ]);
    expect(r.holdings[0]!.quantity.toFixed()).toBe('2');
    expect(r.holdings[0]!.costBasis.toFixed()).toBe(method === 'FIFO' ? '28.75' : '13.75');
    expect(r.summary.model === 'us_capital_gains' && r.summary.form8949).toHaveLength(3);
    expect(r.specificIdentifications).toEqual([choice]);
    expect(JSON.stringify(calculate({ ...settings, events: [old, recent, sale, next] }))).toBe(
      JSON.stringify(r),
    );
    expect(JSON.stringify(settings)).toBe(original);
  },
);

it('applies the choice to the swap, never to an additional fee paid from the same pool', () => {
  const swap = {
    ...sell(
      sale.timestamp,
      'wallet',
      amt('1', 'BTC'),
      amt('7', 'ETH', ['30', 'USD']),
      amt('0.5', 'BTC'),
    ),
    id: sale.id,
  };
  const r = calculate({
    ...input,
    events: [old, recent, swap],
    specificIdentifications: [pick(recent.id + '#0')],
  });
  expect(r.disposals.map((d) => [d.kind, d.lotId, d.costBasis.toFixed()])).toEqual([
    ['swap', recent.id + '#0', '20'],
    ['fee', old.id + '#0', '2.5'],
  ]);
  expect(
    r.lots.find((l) => l.id === recent.id + '#0')!.yearEnd!.reductions.map((x) => x.kind),
  ).toEqual(['swap']);
});

it('uses the destination child lot after a transfer and honors a past choice in later years', () => {
  const move = transfer('2025-01-01T15:00:00Z', 'wallet', 'second', 'BTC', '1');
  const sold = { ...sell(sale.timestamp, 'second', amt('1', 'BTC'), usd('30')), id: sale.id };
  const events = [old, move, sold];
  const select = (id: string) => ({
    ...input,
    events,
    specificIdentifications: [{ ...pick(id), accountId: 'second' }],
  });
  expect(() => calculate(select(old.id + '#0'))).toThrow(/unavailable/);
  const key = old.id + '#0>' + move.id;
  const r = calculate(select(key));
  expect(r.disposals[0]).toMatchObject({ lotId: key, acquiredAt: old.timestamp, term: 'long' });
  expect(r.lots.find((l) => l.id === key)?.yearEnd).toBeUndefined();
  const later = calculate({ ...input, taxYear: 2026 });
  expect(later.disposals).toEqual([]);
  expect(later.lots[1]!.yearEnd!.costBasis.toFixed()).toBe('25');
  expect(later.specificIdentifications).toEqual([choice]);
});

it('rejects duplicate, ambiguous or unusable selections without silently switching methods', () => {
  const first = old.id + '#0';
  const invalid: SpecificIdentification[][] = [
    [choice, choice],
    [{ ...choice, reference: ' ' }],
    [{ ...choice, accountId: 'other' }],
    [{ ...choice, asset: 'ETH' }],
    [{ ...choice, eventId: old.id }],
    [{ ...choice, eventId: 'missing' }],
    [pick('unknown')],
    [pick(first, '0.5')],
    [pick(first, '2')],
    [{ ...choice, lots: [] }],
    [
      {
        ...choice,
        lots: [
          { lotId: first, quantity: '0.5' },
          { lotId: first, quantity: '0.5' },
        ],
      },
    ],
    [
      {
        ...choice,
        lots: [
          { lotId: first, quantity: '1' },
          { lotId: recent.id + '#0', quantity: '0.' + '0'.repeat(64) + '1' },
        ],
      },
    ],
    ...['0', '-1', 'NaN', '1e0', '1.', '+1'].map((q) => [pick(first, q)]),
  ];
  for (const specificIdentifications of invalid)
    expect(() => calculate({ ...input, specificIdentifications })).toThrow(IdentificationError);
  expect(() => calculate({ ...input, rulePack: jp })).toThrow(/per-wallet/);
  expect(() => calculate({ ...input, taxYear: 2024 })).toThrow(/by the end/);
  expect(() => calculate({ ...input, events: [...input.events, sale] })).toThrow(/ambiguous/);
  expect(() => calculate({ ...input, events: [...input.events, old] })).toThrow(/Ambiguous lot/);
});

it('validates availability at trade time, including already used, future and shortfall units', () => {
  const third = buy('2025-03-01T15:00:00Z', 'wallet', amt('1', 'BTC'), usd('4'));
  const one = buy(old.timestamp, 'wallet', amt('1', 'BTC'), usd('4'));
  const selected = pick(one.id + '#0');
  expect(() =>
    calculate({
      ...input,
      events: [one, recent, sale, next],
      specificIdentifications: [selected, { ...selected, eventId: next.id }],
    }),
  ).toThrow(/unavailable/);
  expect(() =>
    calculate({
      ...input,
      events: [old, sale, third],
      specificIdentifications: [pick(third.id + '#0')],
    }),
  ).toThrow(/unavailable/);
  const move = transfer(old.timestamp, 'empty', 'middle', 'BTC', '1');
  const again = transfer(recent.timestamp, 'middle', 'wallet', 'BTC', '1');
  expect(() =>
    calculate({
      ...input,
      events: [move, again, sale],
      specificIdentifications: [pick(move.id + '#0.shortfall>' + again.id)],
    }),
  ).toThrow(/shortfall/);
});

it('conserves units and basis for arbitrary non-contiguous selections and the next default sale', () => {
  const lot = fc.record({
    price: fc.integer({ min: 1, max: 99999 }),
    used: fc.integer({ min: 0, max: 5 }),
  });
  fc.assert(
    fc.property(
      fc.array(lot, { minLength: 3, maxLength: 16 }),
      fc.constantFrom('FIFO' as const, 'LIFO' as const, 'HIFO' as const),
      (entries, method) => {
        const buys = entries.map((row) =>
          buy(old.timestamp, 'wallet', amt('5', 'BTC'), usd(String(row.price * 5))),
        );
        const picked = entries
          .flatMap(({ used }, i) =>
            used ? [{ lotId: buys[i]!.id + '#0', quantity: String(used) }] : [],
          )
          .reverse();
        const total = entries.reduce((n, l) => n + l.used, 0);
        fc.pre(total > 0 && total < entries.length * 5);
        const trade = sell(sale.timestamp, 'wallet', amt(String(total), 'BTC'), usd('1000'));
        const result = calculate({
          ...input,
          methods: { default: method },
          events: [trade, ...buys, next],
          specificIdentifications: [{ ...choice, eventId: trade.id, lots: picked }],
        });
        const parts = result.disposals.filter((d) => d.eventId === trade.id);
        expect(parts.map((d) => d.lotId)).toEqual(picked.map((l) => l.lotId));
        expect(sum(parts.map((d) => d.proceeds)).toFixed()).toBe('1000');
        expect(sum(parts.map((d) => d.costBasis)).toFixed()).toBe(
          String(entries.reduce((n, l) => n + l.used * l.price, 0)),
        );
        const all = [...result.disposals, ...result.holdings];
        expect(sum(all.map((d) => d.quantity)).eq(dec(String(entries.length * 5)))).toBe(true);
        expect(sum(all.map((d) => d.costBasis)).toFixed()).toBe(
          String(entries.reduce((n, l) => n + 5 * l.price, 0)),
        );
      },
    ),
    { numRuns: 150 },
  );
});
