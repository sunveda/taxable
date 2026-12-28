import type { LedgerEvent } from '@svdt/domain';
import { jp, us } from '@svdt/rule-packs';
import { calculate } from '@svdt/tax-engine';
import { describe, expect, it } from 'vitest';
import { explainTransferMatches, importCsv, matchTransfers, reportTransferMatches } from '../src';

const withdrawal = (
  id: string,
  account: string,
  ts: string,
  asset: string,
  q: string,
): LedgerEvent => ({
  kind: 'external_withdrawal',
  id,
  timestamp: ts,
  accountId: account,
  sent: { asset, quantity: q },
});
const deposit = (
  id: string,
  account: string,
  ts: string,
  asset: string,
  q: string,
): LedgerEvent => ({
  kind: 'external_deposit',
  id,
  timestamp: ts,
  accountId: account,
  received: { asset, quantity: q },
});

describe('matchTransfers', () => {
  it('pairs a withdrawal with the closest deposit and turns the shortfall into a fee', () => {
    const { events, matches } = matchTransfers([
      withdrawal('w1', 'coinbase', '2025-01-01T10:00:00Z', 'BTC', '1'),
      deposit('d-late', 'kraken', '2025-01-02T10:00:00Z', 'BTC', '0.9995'),
      deposit('d1', 'kraken', '2025-01-01T10:30:00Z', 'BTC', '0.9995'),
    ]);
    expect(matches).toEqual([
      {
        withdrawalId: 'w1',
        depositId: 'd1',
        transferId: 'transfer:w1>d1',
        evidence: {
          asset: 'BTC',
          fromAccountId: 'coinbase',
          toAccountId: 'kraken',
          withdrawnAt: '2025-01-01T10:00:00Z',
          depositedAt: '2025-01-01T10:30:00Z',
          sentQuantity: '1',
          receivedQuantity: '0.9995',
          feeQuantity: '0.0005',
        },
      },
    ]);
    expect(events.map((e) => e.id)).toEqual(['transfer:w1>d1', 'd-late']);
    expect(events[0]).toMatchObject({
      kind: 'transfer',
      fromAccountId: 'coinbase',
      toAccountId: 'kraken',
      quantity: '0.9995',
      fee: { asset: 'BTC', quantity: '0.0005' },
    });
  });

  it('uses the deposit ID after comparing absolute time gaps and exact shortfalls', () => {
    const sent = withdrawal('w', 'exchange', '2025-01-01T10:00:00Z', 'BTC', '1');
    const early = deposit('z', 'first', '2025-01-01T09:50:00Z', 'BTC', '0.99');
    const late = deposit('b', 'second', '2025-01-01T10:10:00Z', 'BTC', '0.99');
    const largerFee = deposit('a', 'third', '2025-01-01T10:10:00Z', 'BTC', '0.989999999999999999');
    for (const candidates of [
      [early, late, largerFee],
      [largerFee, late, early],
    ]) {
      const { matches, events } = matchTransfers([sent, ...candidates]);
      expect(matches).toMatchObject([
        { depositId: 'b', evidence: { toAccountId: 'second', feeQuantity: '0.01' } },
      ]);
      expect(events.map((e) => e.id).sort()).toEqual(['a', 'transfer:w>b', 'z']);
    }
  });

  it('includes both sides when either timestamp is in the local reporting year', () => {
    const { matches } = matchTransfers([
      withdrawal('w', 'a', '2025-12-31T14:59:00Z', 'BTC', '1'),
      deposit('d', 'b', '2025-12-31T15:01:00Z', 'BTC', '1'),
    ]);
    expect(matches).toHaveLength(1);
    for (const taxYear of [2025, 2026]) {
      expect(reportTransferMatches(matches, { taxYear, timeZone: 'Asia/Tokyo' })).toEqual(matches);
    }
    expect(reportTransferMatches(matches, { taxYear: 2026, timeZone: 'UTC' })).toEqual([
      { withdrawalId: 'w', depositId: 'd', transferId: 'transfer:w>d', evidence: null },
    ]);
  });

  it.each([
    ['deposit before withdrawal', deposit('d', 'k', '2025-01-01T09:00:00Z', 'BTC', '1')],
    ['outside the window', deposit('d', 'k', '2025-01-05T11:00:00Z', 'BTC', '1')],
    ['different asset', deposit('d', 'k', '2025-01-01T11:00:00Z', 'ETH', '1')],
    ['more than was sent', deposit('d', 'k', '2025-01-01T11:00:00Z', 'BTC', '1.1')],
    ['fee too large', deposit('d', 'k', '2025-01-01T11:00:00Z', 'BTC', '0.9')],
    ['same account', deposit('d', 'c', '2025-01-01T11:00:00Z', 'BTC', '1')],
  ])('does not match: %s', (_name, d) => {
    const { matches } = matchTransfers([
      withdrawal('w', 'c', '2025-01-01T10:00:00Z', 'BTC', '1'),
      d,
    ]);
    expect(matches).toEqual([]);
  });
});

describe('end to end: import → match → calculate', () => {
  it('retains a deposit with a stated acquisition date and matches the next eligible deposit', () => {
    const header =
      'timestamp,type,account,sent_asset,sent_quantity,received_asset,received_quantity,acquired_at,id';
    const acquiredAt = '2023-06-01T00:00:00Z';
    const csv = [
      header,
      '2025-02-01T12:00:00Z,withdrawal,exchange,BTC,1,,,,send',
      `2025-02-01T12:01:00Z,deposit,vault,,,BTC,1,${acquiredAt},dated`,
      '2025-02-01T12:10:00Z,deposit,other,,,BTC,1,,received',
    ].join('\n');
    const imported = importCsv(csv, { accountId: 'source' });
    expect(imported.warnings).toEqual([]);
    const { events, matches } = matchTransfers(imported.events);
    expect(matches.map((match) => match.depositId)).toEqual(['canonical:source:received']);

    const report = calculate({ rulePack: us, taxYear: 2025, events });
    const eventId = 'canonical:source:dated';
    expect(report.lots).toContainEqual(
      expect.objectContaining({ eventId, acquiredAt, origin: 'external_deposit' }),
    );
    expect(report.issues).toContainEqual(
      expect.objectContaining({ kind: 'missing_basis', eventIds: [eventId] }),
    );
  });

  it('US: basis and holding period follow coins from Coinbase to Kraken', () => {
    const coinbase = importCsv(
      [
        'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes',
        'c1,2024-01-15 17:00:00 UTC,Buy,BTC,1,USD,$40000,$40000,$40010,$10,',
        'c2,2024-06-01 17:00:00 UTC,Send,BTC,1,USD,$68000,$68000,$68000,$0,',
      ].join('\n'),
      { accountId: 'coinbase' },
    );
    const kraken = importCsv(
      [
        'txid,refid,time,type,subtype,aclass,asset,wallet,amount,fee,balance',
        'L1,D1,2024-06-01 17:40:00,deposit,,currency,XXBT,spot / main,0.9999,0,0.9999',
        'L2,T1,2025-03-01 12:00:00,trade,,currency,XXBT,spot / main,-0.9999,0,0',
        'L3,T1,2025-03-01 12:00:00,trade,,currency,ZUSD,spot / main,90000,90,89910',
      ].join('\n'),
      { accountId: 'kraken' },
    );
    const { events, matches } = matchTransfers([...coinbase.events, ...kraken.events]);
    expect(matches).toHaveLength(1);

    const r = calculate({
      rulePack: us,
      taxYear: 2025,
      events,
      prices: [
        {
          asset: 'BTC',
          currency: 'USD',
          timestamp: '2024-06-01T17:00:00Z',
          unitPrice: '68000',
          source: 'test',
        },
      ],
    });
    expect(r.disposals).toHaveLength(1);
    const sale = r.disposals[0]!;
    expect(sale.accountId).toBe('kraken');
    expect(sale.term).toBe('long');
    expect(sale.acquiredAt).toBe('2024-01-15T17:00:00Z');
    // Basis: $40,010 × 0.9999 (0.0001 BTC went to the network fee in 2024).
    expect(sale.costBasis.toFixed()).toBe('40005.999');
    expect(sale.gain.toFixed()).toBe('49904.001');
    expect(r.issues).toEqual([]);
  });

  it('JP: negative increases cannot create false transfer matches or income', () => {
    const parsed = importCsv(
      [
        '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量',
        '2025/06/12 10:00:00,受取,ETH,-0.25,,',
        '2025/06/12 10:00:00,ステーキング報酬,ETH,-0.25,,',
        '2025/06/12 10:00:00,ステーキング報酬,ETH,0.1,,',
      ].join('\n'),
      { accountId: 'wallet' },
    );
    const timestamp = '2025-06-12T10:00:00+09:00';
    const { matches } = matchTransfers([
      withdrawal('w', 'other-wallet', timestamp, 'ETH', '0.25'),
      ...parsed.events,
    ]);
    expect(matches).toHaveLength(0);
    const report = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: parsed.events,
      prices: [
        { asset: 'ETH', currency: 'JPY', timestamp, unitPrice: '400000', source: 'fixture' },
      ],
    });
    if (report.summary.model !== 'jp_miscellaneous_income') throw Error('expected JP summary');
    expect(report.summary.income.staking?.toFixed()).toBe('40000');
  });

  it('JP: a Coincheck staking credit stays separate from a same-size withdrawal and reaches the income report', () => {
    const time = '2025-06-12T10:00:00+09:00';
    const receipt = importCsv(
      [
        '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,社名,備考',
        '2025/06/12 10:00:00,受取,ETH,0.25,,,コインチェック株式会社,ステーキング報酬',
      ].join('\n'),
      { accountId: 'my-coincheck' },
    );
    const { matches } = matchTransfers([
      withdrawal('w', 'other-wallet', time, 'ETH', '0.25'),
      ...receipt.events,
    ]);
    expect(matches).toHaveLength(0);
    const report = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: receipt.events,
      prices: [
        { asset: 'ETH', currency: 'JPY', timestamp: time, unitPrice: '400000', source: 'fixture' },
      ],
    });
    if (report.summary.model !== 'jp_miscellaneous_income') throw new Error('expected JP summary');
    expect(report.summary.income.staking?.toFixed()).toBe('100000');
    expect(report.issues).toEqual([]);
  });

  it('JP: bitFlyer and Coincheck files pool into one total average', () => {
    const bitflyer = importCsv(
      [
        '取引日時,通貨,取引種別,取引価格,通貨1,通貨1数量,手数料,通貨1の対円レート,通貨2,通貨2数量,自己・媒介,注文 ID,備考',
        '2025/02/01 10:00:00,BTC/JPY,買い,10000000,BTC,0.1,0,10000000,JPY,-1000000,自己,A1,',
      ].join('\n'),
      { accountId: 'bitflyer' },
    );
    const coincheck = importCsv(
      [
        '取引日時,取引種別,取引形態,通貨ペア,増加通貨名,増加数量,減少通貨名,減少数量,約定代金,約定価格,手数料通貨,手数料数量,送付元アドレス,送付先アドレス,登録番号,社名,備考',
        '2025/05/01 10:00:00,売却,媒介,btc_jpy,JPY,800000,BTC,0.05,,,,,,,,,',
        '2025/09/01 10:00:00,購入,自己,btc_jpy,BTC,0.1,JPY,1500000,,,,,,,,,',
      ].join('\n'),
      { accountId: 'coincheck' },
    );
    const r = calculate({
      rulePack: jp,
      taxYear: 2025,
      events: [...bitflyer.events, ...coincheck.events],
    });
    // Total average: (1,000,000 + 1,500,000) / 0.2 = 12,500,000 per BTC → basis 625,000.
    expect(r.disposals.map((d) => [d.accountId, d.costBasis.toFixed(), d.gain.toFixed()])).toEqual([
      ['coincheck', '625000', '175000'],
    ]);
  });
});

describe('unmatched transfer explanations', () => {
  const now = '2025-01-01T10:00:00Z';
  it('counts eligible counterparts and traces the earliest one even if another match is closer', () => {
    const rows = [
      withdrawal('w1', 'a', now, 'BTC', '1'),
      withdrawal('w2', 'a', now, 'BTC', '1'),
      withdrawal('w3', 'a', now, 'BTC', '1'),
      deposit('late', 'b', now, 'BTC', '1'),
      deposit('early', 'b', '2025-01-01T09:30:00Z', 'BTC', '0.98'),
      deposit('too-small', 'b', now, 'BTC', '0.97'),
      deposit('same-account', 'a', now, 'BTC', '1'),
    ];
    for (const input of [rows, [...rows].reverse()]) {
      const { competition, reasons, ...result } = explainTransferMatches(input);
      expect(result).toEqual(matchTransfers(input));
      expect(reasons.get('w3')).toBe('paired_elsewhere');
      expect(Object.fromEntries(competition)).toEqual({
        w3: { eligible: 2, withdrawalId: 'w2', depositId: 'early' },
      });
    }
  });
  it('keeps both sides of a competition visible without altering either chosen pair', () => {
    const rows = [
      withdrawal('w1', 'a', now, 'BTC', '1'),
      withdrawal('w2', 'a', now, 'BTC', '1'),
      deposit('d1', 'b', now, 'BTC', '1'),
      deposit('d2', 'b', now, 'BTC', '0.96'),
      withdrawal('w3', 'b', now, 'ETH', '2'),
      deposit('d3', 'a', now, 'ETH', '2'),
      deposit('d4', 'a', now, 'ETH', '2'),
      withdrawal('w4', 'b', now, 'ETH', '4'),
    ];
    for (const input of [rows, [...rows].reverse()]) {
      const { reasons, competition, ...result } = explainTransferMatches(input);
      expect(Object.fromEntries(competition)).toEqual({
        w2: { eligible: 1, withdrawalId: 'w1', depositId: 'd1' },
        d4: { eligible: 1, withdrawalId: 'w3', depositId: 'd3' },
      });
      expect(result).toEqual(matchTransfers(input));
      expect(result.matches.map((m) => m.transferId)).toEqual(['transfer:w1>d1', 'transfer:w3>d3']);
      expect(Object.fromEntries(reasons)).toEqual({
        w2: 'paired_elsewhere',
        d4: 'paired_elsewhere',
        w4: 'received_less',
        d2: 'received_less',
      });
    }
  });

  it('ignores same-account movements even when the asset exists on both sides', () => {
    const w = withdrawal('w', 'a', now, 'BTC', '1');
    const d = deposit('d', 'a', now, 'BTC', '1');
    expect(Object.fromEntries(explainTransferMatches([w, d]).reasons)).toEqual({
      w: 'no_counterpart',
      d: 'no_counterpart',
    });
    const later = deposit('late', 'b', '2025-01-10T10:00:00Z', 'BTC', '1');
    expect(Object.fromEntries(explainTransferMatches([w, d, later]).reasons)).toEqual({
      w: 'outside_window',
      d: 'no_counterpart',
      late: 'outside_window',
    });
  });

  it('uses the actual matcher options and decimal boundaries', () => {
    const rows = [
      withdrawal('w', 'a', now, 'BTC', '1'),
      deposit('d', 'b', '2025-01-01T09:30:00Z', 'BTC', '0.97999999999999999999'),
    ];
    expect(explainTransferMatches(rows).reasons.get('w')).toBe('received_less');
    expect(explainTransferMatches(rows, { clockSkewMinutes: 29 }).reasons.get('d')).toBe(
      'outside_window',
    );
    const options = { maxFeeRatio: '0.02000000000000000001' };
    const { reasons, competition, ...result } = explainTransferMatches(rows, options);
    expect(competition.size).toBe(0);
    expect(result).toEqual(matchTransfers(rows, options));
    expect(result.matches).toHaveLength(1);
    expect(reasons.size).toBe(0);
  });
});
