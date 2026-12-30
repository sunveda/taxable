import { describe, expect, it } from 'vitest';
import { importCsv, UnknownFormatError } from '../src';

const broker = '処理時間,通貨ペア,方向,約定量,約定価格,基軸通貨,約定総額,決済通貨,注文ID';
const exchange =
  '処理時間,注文ステータス,通貨ペア,方向,約定量,約定価格,決済通貨,約定総額,基軸通貨,手数料,通貨単位,注文ID';
const buy = '2025/1/1 0:01:02,btc/jpy,買い,0.002,8000000,btc,16000,jpy,90071992547409931';
const sell =
  '2025-12-31T19:20:30Z,指値,BTC_JPY,売り,0.001,"10,000,000",JPY,10000,BTC,1.2,JPY,90071992547409931';
const read = (header: string, ...rows: string[]) =>
  importCsv([header, ...rows].join('\r\n'), { accountId: 'a:b' });

describe('BitTrade synthetic yen statements', () => {
  it('separates order identities by venue and account, keeps the source and date, and uses gross amounts', () => {
    const csv = ['\ufeff"prep\nline"', broker, buy].join('\r\n');
    const result = importCsv(csv, { accountId: 'a:b' });
    expect(result.importer.format.status).toBe('unverified');
    expect(result.events).toEqual([
      {
        kind: 'trade',
        id: 'bittrade:brokerage:a%3Ab:90071992547409931',
        accountId: 'a:b',
        timestamp: '2025-01-01T00:01:02+09:00',
        sent: { asset: 'fiat:JPY', quantity: '16000' },
        received: { asset: 'BTC', quantity: '0.002' },
        sourceRef: 'line 4',
      },
    ]);
    expect(result.warnings).toMatchObject([
      { line: 4, code: 'assumption', messageJa: expect.any(String) },
    ]);
    expect(read(broker, buy).events[0]?.id).toBe(result.events[0]?.id);
    expect(importCsv(csv, { accountId: 'other' }).events[0]?.id).not.toBe(result.events[0]?.id);
    const other = read(exchange, sell);
    expect(other.importer.format.status).toBe('unverified');
    expect(other.events).toEqual([
      {
        kind: 'trade',
        id: 'bittrade:exchange:a%3Ab:90071992547409931',
        accountId: 'a:b',
        timestamp: '2025-12-31T19:20:30Z',
        sent: { asset: 'BTC', quantity: '0.001' },
        received: { asset: 'fiat:JPY', quantity: '10000' },
        fee: { asset: 'fiat:JPY', quantity: '1.2' },
        sourceRef: 'line 2',
      },
    ]);
    expect(other.warnings).toMatchObject([{ line: 2, code: 'assumption' }]);
  });
  it('supports explicit zero and coin fees without netting them against the trade', () => {
    const trade = sell
      .replace('売り', '買い')
      .replace('指値', '成行')
      .replace('1.2,JPY', '0.000001,BTC');
    expect(read(exchange, trade).events[0]).toMatchObject({
      received: { quantity: '0.001' },
      fee: { asset: 'BTC', quantity: '0.000001' },
    });
    const zero = read(exchange, trade.replace('0.000001,BTC', '0,'));
    expect(zero.events).toHaveLength(1);
    expect(zero.events[0]).not.toHaveProperty('fee');
  });
  it('rejects extra or missing columns even when a format is forced', () => {
    for (const header of [
      exchange,
      broker + ',注文ID',
      broker + ',手数料',
      broker.replace('基軸通貨', ''),
      broker.replace('処理時間', '取引日時（昇順）'),
    ]) {
      expect(() =>
        importCsv(header + '\n' + sell, {
          accountId: 'account',
          importerId: 'bittrade.brokerage.csv.v1',
        }),
      ).toThrow(UnknownFormatError);
    }
    expect(() => read(exchange.replace('注文ステータス', 'other'), sell)).toThrow(
      UnknownFormatError,
    );
    expect(() => read(broker + ',手数料', buy + ',1')).toThrow(UnknownFormatError);
  });
  it.each([
    [buy.replace('買い', '取消'), 'unsupported_type'],
    [buy.replace('2025/1/1', '2025/2/29'), 'invalid_timestamp'],
    [buy.replace('btc/jpy', 'eth/jpy'), 'unrecognized_row'],
    [buy.replaceAll('btc', 'usd'), 'unrecognized_row'],
    [buy.replaceAll('jpy', 'usd'), 'unrecognized_row'],
    [buy.replace('16000', '16001'), 'invalid_number'],
    [buy.replace('0.002', '-0.002'), 'invalid_number'],
    [buy.replace('0.002', '2e-3'), 'invalid_number'],
    [buy.replace('8000000', '0'), 'invalid_number'],
    [buy.replace('16000', '"16,00,0"'), 'invalid_number'],
    [buy.replace('90071992547409931', ''), 'unrecognized_row'],
    [buy + ',unexpected', 'unrecognized_row'],
    [sell.replace('指値', '一部約定'), 'unsupported_type'],
    [sell.replace('1.2,JPY', '1.2,ETH'), 'unrecognized_row'],
    [sell.replace('1.2,JPY', '1.2,'), 'unrecognized_row'],
    [sell.replace('1.2,JPY', '-1,JPY'), 'invalid_number'],
    [sell.replace('1.2,JPY', ',JPY'), 'invalid_number'],
    [sell.replace('1.2,JPY', '0.001,BTC'), 'invalid_number'],
  ])('holds invalid row %s', (row, code) => {
    const result = read(row.startsWith('2025-') ? exchange : broker, row);
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ line: 2, code, messageJa: expect.any(String) }]);
  });
  it.each([
    [exchange, sell],
    [broker, buy],
  ])('holds all repeated order rows in %s, including possible identical fills', (header, row) => {
    const other = row.replace('90071992547409931', '90071992547409932');
    const result = read(header, row, other, row, row + ',extra');
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
    expect(result.events[0]?.sourceRef).toBe('line 3');
    expect([...result.priorEventIdsByLine!.keys()]).toEqual([2, 4, 5]);
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'assumption'],
      [4, 'unrecognized_row'],
      [5, 'unrecognized_row'],
    ]);
  });
});
