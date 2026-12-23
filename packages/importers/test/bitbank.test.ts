import { describe, expect, it } from 'vitest';
import { importCsv, UnknownFormatError } from '../src';

const header = '注文ID,通貨,売/買,数量,指値価格,売買日時';
const date = '2025/01/01 00:01:02';
const read = (rows: string[], accountId = '販売所') =>
  importCsv('\ufeff' + [header, ...rows].join('\r\n'), { accountId });

describe('bitbank 販売所 売買履歴 (synthetic examples)', () => {
  it('preserves the unrounded yen product, sides and statement line', () => {
    const result = read([
      `176,btc,買,0.00009542,10479030,${date}`,
      `177,bcc,売,1.05,10000.05,${date}`,
    ]);
    expect(result.events).toEqual([
      {
        kind: 'trade',
        accountId: '販売所',
        id: 'bitbank:brokerage:' + encodeURIComponent('販売所') + ':176',
        timestamp: '2025-01-01T00:01:02+09:00',
        sourceRef: 'line 2',
        sent: { asset: 'fiat:JPY', quantity: '999.9090426' },
        received: { asset: 'BTC', quantity: '0.00009542' },
      },
      {
        kind: 'trade',
        accountId: '販売所',
        id: 'bitbank:brokerage:' + encodeURIComponent('販売所') + ':177',
        timestamp: '2025-01-01T00:01:02+09:00',
        sourceRef: 'line 3',
        sent: { asset: 'BCH', quantity: '1.05' },
        received: { asset: 'fiat:JPY', quantity: '10500.0525' },
      },
    ]);
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'assumption'],
      [3, 'assumption'],
    ]);
  });

  it('keeps one identical order, withholds conflicting rows and distinguishes accounts', () => {
    const row = `100,btc,買,1,2,${date}`;
    const conflict = `101,mkr,売,1,100,${date}`;
    const result = read([row, conflict, row, conflict.replace('100,2025', '101,2025')]);
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 1 });
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'assumption'],
      [3, 'unrecognized_row'],
      [4, 'assumption'],
      [5, 'unrecognized_row'],
    ]);
    for (const warning of result.warnings.filter((w) => w.code === 'unrecognized_row')) {
      expect(warning.message).toContain('101');
      expect(warning.messageJa).toContain('101');
    }
    expect(result.events[0]?.id).not.toBe(read([row], 'personal').events[0]?.id);
  });

  it('preserves the listed units on ratio-changing migrations and maps simple ticker renames', () => {
    const result = read(
      ['matic', 'pol', 'rndr', 'render', 'mkr', 'sky'].map(
        (ticker, i) => `${i},${ticker},買,2,3,${date}`,
      ),
    );
    expect(result.events.map((e) => e.kind === 'trade' && e.received.asset)).toEqual([
      'POL',
      'POL',
      'RENDER',
      'RENDER',
      'MKR',
      'SKY',
    ]);
  });

  it.each([
    [`,btc,買,1,2,${date}`, 'unrecognized_row'],
    [`1,jpy,買,1,2,${date}`, 'unrecognized_row'],
    [`1,btc/jpy,買,1,2,${date}`, 'unrecognized_row'],
    [`1,btc,予約,1,2,${date}`, 'unsupported_type'],
    [`1,btc,買,0,2,${date}`, 'invalid_number'],
    [`1,btc,買,1,-2,${date}`, 'invalid_number'],
    [`1,btc,買,1,2 USD,${date}`, 'invalid_number'],
    ['1,btc,買,1,2,2025/02/30 01:02:03', 'invalid_timestamp'],
    ['1,btc,買,1,2,2025-01-01T00:00:00Z', 'invalid_timestamp'],
  ])('warns on invalid order %s', (row, code) => {
    const result = read([row]);
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ line: 2, code }]);
  });

  it.each([
    '定期購入結果,注文ID,コイン,数量,価格,注文日時',
    '注文ID,取引ID,通貨ペア,タイプ,売/買,数量,価格,手数料,M/T,取引日時',
  ])('leaves other bitbank exports unclaimed: %s', (other) => {
    expect(() => importCsv(other, { accountId: 'bitbank' })).toThrow(UnknownFormatError);
  });
});

it('rejects ambiguous bitbank order columns even when duplicate headings have spaces', () => {
  expect(() => importCsv(header + ', 数量 ', { accountId: 'wallet' })).toThrow(/数量/);
});

it('withholds every copy of an order with an extra populated cell and keeps the next valid order', () => {
  const row = `100,btc,買,1,2,${date}`;
  const result = read([row, row + ',unexpected', row.replace('100', '101') + ','], 'venue');
  expect(result.events.map((event) => event.id)).toEqual(['bitbank:brokerage:venue:101']);
  expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 0 });
  expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
    [2, 'unrecognized_row'],
    [3, 'unrecognized_row'],
    [4, 'assumption'],
  ]);
  expect(result.priorEventIdsByLine?.get(2)).toEqual(['bitbank:brokerage:venue:100']);
  expect(result.priorEventIdsByLine?.get(3)).toEqual(['bitbank:brokerage:venue:100']);
});
