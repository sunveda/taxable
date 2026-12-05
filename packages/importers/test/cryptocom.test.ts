import { describe, expect, it } from 'vitest';
import { importCsv } from '../src';

const columns =
  'Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind';
const date = '2025-02-14 01:02:03';
const row = (legs: string, kind: string) => [date, 'wallet', legs, kind].join(',');
const read = (rows: string[], header = columns, accountId = 'wallet') =>
  importCsv([header, ...rows].join('\n'), { accountId });

describe('Crypto.com App Token Wallet', () => {
  it.each(['Amount', 'Transaction Kind', 'Native Amount (in USD)', 'Transaction Hash'])(
    'rejects a repeated %s before importing any rows',
    (column) => {
      const header = columns + ',Transaction Hash,' + column;
      const csv = ['Token Wallet', header, row('BTC,1,,,USD,2,2', 'crypto_deposit')].join('\n');
      expect(() => importCsv(csv, { accountId: 'wallet' })).toThrow(
        expect.objectContaining({ code: 'duplicate_csv_column', line: 2, column }),
      );
    },
  );

  it.each([
    row('DOT,-2,,,USD,-3,-3', 'dust_conversion_debited') + ',unexpected',
    row('DOT,-2,,,USD,-3,-3,shifted', 'dust_conversion_debited'),
  ])('withholds an incomplete dust group and imports independent rows', (malformed) => {
    const otherDate = '2025-02-15 02:00:00';
    const r = read([
      row('UNI,-1,,,USD,-2,-2', 'dust_conversion_debited'),
      row('CRO,9,,,USD,9,9', 'dust_conversion_credited'),
      malformed,
      row('ETH,0.1,,,USD,5,5', 'crypto_deposit') + ',,,',
      row('BTC,0.2,,,USD,10,10', 'crypto_deposit') + ',unexpected',
      row('DOT,-3,,,USD,-7,-7', 'dust_conversion_debited').replace(date, otherDate),
      row('CRO,7,,,USD,7,7', 'dust_conversion_credited').replace(date, otherDate),
    ]);
    expect(r.stats).toEqual({ rows: 7, imported: 3, skipped: 0 });
    expect(r.events).toMatchObject([
      { kind: 'external_deposit', received: { asset: 'ETH', quantity: '0.1' } },
      {
        kind: 'trade',
        sent: { asset: 'DOT', quantity: '3' },
        received: { asset: 'CRO', quantity: '7' },
      },
    ]);
    expect(r.warnings.map((w) => w.line)).toEqual([2, 3, 4, 6]);
    expect(r.warnings[2]?.message).toMatch(/beyond the CSV header/);
  });

  it('keeps a currency label in an amount from changing the units of a transaction', () => {
    const result = read([
      row('ETH,2 BTC,,,USD,10,10', 'crypto_deposit'),
      row('USD,-10,ETH,2 BTC,USD,10,10', 'viban_purchase'),
      row('ETH,2,,,JPY,100 EUR,5', 'crypto_earn_interest_paid'),
    ]);
    expect(result.events).toMatchObject([
      {
        kind: 'income',
        received: { asset: 'ETH', quantity: '2', value: { amount: '5', currency: 'USD' } },
      },
    ]);
    expect(result.warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'invalid_number'],
      [3, 'unrecognized_row'],
      [4, 'assumption'],
    ]);
  });

  it('uses actual fiat legs, values crypto swaps, and flags estimated card charges', () => {
    const r = read([
      row('EUR,-75,BTC,0.003,EUR,79,85', 'viban_purchase'),
      row('DOGE,-100,EUR,10.33,EUR,11,12', 'crypto_viban_exchange'),
      row('BTC,-0.002,ETH,0.052,EUR,78,83', 'crypto_exchange'),
      row('ETH,0.012,,,USD,31.25,31.25', 'crypto_purchase'),
    ]);
    expect(r.importer).toMatchObject({
      id: 'cryptocom.token-wallet.csv.v1',
      format: { status: 'unverified' },
    });
    expect(r.stats).toEqual({ rows: 4, imported: 4, skipped: 0 });
    expect(r.events).toMatchObject([
      {
        kind: 'trade',
        sent: { asset: 'fiat:EUR', quantity: '75' },
        received: { asset: 'BTC', quantity: '0.003' },
      },
      {
        kind: 'trade',
        sent: { asset: 'DOGE', quantity: '100' },
        received: { asset: 'fiat:EUR', quantity: '10.33' },
      },
      {
        kind: 'trade',
        sent: { asset: 'BTC', quantity: '0.002' },
        received: { asset: 'ETH', quantity: '0.052', value: { currency: 'EUR', amount: '78' } },
      },
      { kind: 'trade', sent: { asset: 'fiat:USD', quantity: '31.25' }, received: { asset: 'ETH' } },
    ]);
    expect(r.events[0]).toMatchObject({ sourceRef: 'line 2', timestamp: '2025-02-14T01:02:03Z' });
    expect(r.warnings).toMatchObject([{ line: 5, code: 'assumption' }]);
  });

  it('imports movements and income with distinct, stable account-scoped IDs across header versions', () => {
    const rows = [
      row('CRO,1.030000001,,,JPY,8,0.06', 'mco_stake_reward'),
      row('ETH,0.02,,,USD,12,12', 'crypto_earn_interest_paid'),
      row('BTC,0.01,,,USD,320,320', 'exchange_to_crypto_transfer'),
      row('CRO,-2,,,EUR,-3,-4', 'crypto_to_exchange_transfer'),
      row('CRO,2,,,EUR,3,4', 'crypto_transfer'),
      row('CRO,-2,,,EUR,-3,-4', 'crypto_transfer'),
    ];
    const r = read([...rows, rows[0]!]);
    expect(r.warnings).toEqual([]);
    expect(r.events).toMatchObject([
      {
        kind: 'income',
        incomeType: 'staking',
        received: { quantity: '1.030000001', value: { currency: 'JPY', amount: '8' } },
      },
      { kind: 'income', incomeType: 'interest' },
      { kind: 'external_deposit' },
      {
        kind: 'external_withdrawal',
        sent: { quantity: '2', value: { currency: 'EUR', amount: '3' } },
      },
      { kind: 'external_deposit' },
      { kind: 'external_withdrawal' },
      { kind: 'income' },
    ]);
    expect(new Set(r.events.map((e) => e.id)).size).toBe(7);
    const overlap = read([rows[3]! + ',hash'], columns + ',Transaction Hash');
    expect(overlap.events[0]?.id).toBe(r.events[3]?.id);
    expect(read([rows[3]!], columns, 'other').events[0]?.id).not.toBe(r.events[3]?.id);
  });

  it('recognizes credited program bonuses and leaves purchase rebates for review', () => {
    const r = read(
      [
        'referral_bonus',
        'referral_gift',
        'supercharger_reward_to_app_credited',
        'card_cashback',
      ].map((kind) => row('CRO,12,,,EUR,3,4', kind)),
    );
    expect(r.events).toHaveLength(3);
    expect(r.events.every((e) => e.kind === 'income' && e.incomeType === 'other')).toBe(true);
    expect(r.warnings).toMatchObject([{ line: 5, code: 'unsupported_type' }]);
  });

  it('uses a stated USD equivalent only when the native valuation cannot be used', () => {
    const r = read([
      row('ETH,2,,,EUR,broken,10', 'crypto_earn_interest_paid'),
      row('ETH,-1,,,EUR,,-8', 'crypto_withdrawal'),
      row('BTC,-1,ETH,2,,,18', 'crypto_exchange'),
      row('CRO,2,,,CAD,3,4', 'crypto_deposit'),
      row('CRO,2,,,EUR,broken,5', 'crypto_purchase'),
    ]);
    expect(r.events).toMatchObject([
      { received: { value: { currency: 'USD', amount: '10' } } },
      { sent: { value: { currency: 'USD', amount: '8' } } },
      { received: { value: { currency: 'USD', amount: '18' } } },
      { received: { value: { currency: 'CAD', amount: '3' } } },
    ]);
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'assumption'],
      [3, 'assumption'],
      [4, 'assumption'],
      [6, 'unrecognized_row'],
    ]);
  });

  it('splits a CRO credit using comparable debit values and accounts for every input row', () => {
    const rows = [
      row('UNI,-0.4,,,EUR,-8,-6', 'dust_conversion_debited'),
      row('CRO,9,,,EUR,12,13', 'dust_conversion_credited'),
      row('DOT,-1.2,,,EUR,-2,-3', 'dust_conversion_debited'),
    ];
    const r = read(rows);
    expect(r.stats).toEqual({ rows: 3, imported: 3, skipped: 0 });
    expect(r.events).toMatchObject([
      {
        kind: 'trade',
        sourceRef: 'lines 2,3,4',
        sent: { asset: 'DOT', quantity: '1.2' },
        received: { asset: 'CRO', quantity: '3', value: { currency: 'EUR', amount: '4' } },
      },
      {
        kind: 'trade',
        sourceRef: 'lines 2,3,4',
        sent: { asset: 'UNI', quantity: '0.4' },
        received: { asset: 'CRO', quantity: '6', value: { currency: 'EUR', amount: '8' } },
      },
    ]);
    expect(r.warnings).toMatchObject([{ line: 3, code: 'assumption' }]);
    expect(read([...rows].reverse()).events).toEqual(r.events);
    const noUsd = rows.map((r) => r.replace(/,-?\d+,dust_/, ',,dust_'));
    const native = read(noUsd).events;
    expect(native).toMatchObject([
      { received: { quantity: '1.8', value: { amount: '2.4' } } },
      { received: { quantity: '7.2', value: { amount: '9.6' } } },
    ]);
    expect(native.map((e) => e.id)).toEqual(r.events.map((e) => e.id));
  });

  it('uses USD weights from either fiat column and conserves unequal-scale decimal shares exactly', () => {
    const r = read([
      row('CRO,193.02779901061902311,,,USD,10.59,10.59', 'dust_conversion_credited'),
      row('DOT,-0.62,,,USD,5.837712,', 'dust_conversion_debited'),
      row('UNI,-1.33,,,EUR,5.84,7.1025496', 'dust_conversion_debited'),
    ]);
    expect(r.events).toHaveLength(2);
    // Check the emitted strings in integer units, independently of decimal.js arithmetic.
    const units = (s: string) => {
      const [whole, frac = ''] = s.split('.');
      return BigInt(whole + frac.padEnd(62, '0'));
    };
    const trades = r.events.filter((e) => e.kind === 'trade');
    expect(trades.reduce((n, e) => n + units(e.received.quantity), 0n)).toBe(
      units('193.02779901061902311'),
    );
    expect(trades.reduce((n, e) => n + units(e.received.value!.amount), 0n)).toBe(units('10.59'));
  });

  it('keeps exact quantities for a one-asset conversion even when fiat values round to zero', () => {
    const r = read([
      row('CRO,0.0000130001,,,EUR,0,0', 'dust_conversion_credited'),
      row('DAI,-0.00002,,,EUR,0,0', 'dust_conversion_debited'),
    ]);
    expect(r.events).toMatchObject([
      {
        kind: 'trade',
        sent: { asset: 'DAI', quantity: '0.00002' },
        received: { asset: 'CRO', quantity: '0.0000130001' },
      },
    ]);
    expect(r.events[0]).not.toHaveProperty('received.value');
    expect(r.warnings).toMatchObject([{ line: 2, code: 'assumption' }]);
  });

  it('leaves incomplete, conflicting and unallocatable conversions entirely for review', () => {
    const credit = row('CRO,1,,,EUR,8,8', 'dust_conversion_credited');
    const debit = row('DOT,-1,,,EUR,-8,-8', 'dust_conversion_debited');
    for (const rows of [
      [credit],
      [debit],
      [credit, credit, debit],
      [credit, debit, debit],
      [credit, debit, row('UNI,-1,,,JPY,3,', 'dust_conversion_debited')],
      [credit, debit, row('UNI,-1,,,EUR,0,0', 'dust_conversion_debited')],
      [credit, debit, row('USD,-1,,,EUR,3,3', 'dust_conversion_debited')],
      [credit, debit, row('UNI,1,,,EUR,3,3', 'dust_conversion_debited')],
      [credit, debit.replace(date, '2025-02-14 01:02:04')],
      [
        credit.replace('CRO,1,', 'CRO,1.' + '2'.repeat(61) + ','),
        debit,
        row('UNI,-1,,,USD,-2,-2', 'dust_conversion_debited'),
      ],
      [credit + ',aaa', debit + ',bbb'],
    ]) {
      const r = read(rows, columns + ',Transaction Hash');
      expect(r.events).toEqual([]);
      expect(r.stats.imported).toBe(0);
      expect(r.warnings.map((w) => w.line)).toEqual(rows.map((_, i) => i + 2));
    }
  });

  it('counts reservations separately and reports each unsupported or inconsistent row', () => {
    const r = read([
      row('USD,-5,SOL,11,USD,5,5', 'trading.limit_order.cash_account.purchase_lock'),
      row('USD,-5,SOL,10,USD,5,5', 'trading.limit_order.cash_account.purchase_commit'),
      row('USD,5,SOL,11,USD,5,5', 'trading.limit_order.cash_account.purchase_unlock'),
      row('ETH,-1,,,EUR,-100,-110', 'crypto_earn_program_created'),
      row('CRO,-1,,,USD,-1,-1', 'card_cashback_reverted'),
      row('BTC,-1,,,USD,-2,-2', 'crypto_deposit'),
      row('BTC,-1,CRO,,USD,100,100', 'crypto_exchange'),
      row('BTC,2,,,BTC,2,2', 'crypto_purchase'),
      row('ETH,2,,,USD,broken,10', 'crypto_earn_interest_paid'),
      row('ETH,1,,,USD,10,10', 'crypto_withdrawal').replace(date, 'bad'),
    ]);
    expect(r.stats).toEqual({ rows: 10, imported: 2, skipped: 3 });
    expect(r.warnings.map((w) => [w.line, w.code])).toEqual([
      [6, 'unsupported_type'],
      [7, 'unrecognized_row'],
      [8, 'unrecognized_row'],
      [9, 'unrecognized_row'],
      [10, 'assumption'],
      [11, 'invalid_timestamp'],
    ]);
  });
});
