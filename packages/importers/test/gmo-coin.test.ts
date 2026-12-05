import { jp } from '@svdt/rule-packs';
import { calculate } from '@svdt/tax-engine';
import { describe, expect, it } from 'vitest';
import { importCsv } from '../src';

// Synthetic 明細 statement with exchange fills, a dealer sale and a margin row.
const csv = `日時,精算区分,日本円受渡金額,注文ID,約定ID,建玉ID,銘柄名,注文タイプ,取引区分,売買区分,執行条件,約定数量,約定レート,約定金額,注文手数料,レバレッジ手数料,入出金区分,入出金金額,授受区分,数量,送付手数料,送付先/送付元,トランザクションID
2025/01/03 12:00,日本円入出金,50000,,,,JPY,,,,,,,,,,即時入金,50000,,,,,
2025/01/03 15:21,取引所現物取引,-29579,A,,,BTC,,,買,指値,0.0021,14085714,29580,-1,,,,,,,,
2025/02/01 12:29,取引所現物取引,12170,B,7001,,BTC,,,売,成行,0.001,12171000,12171,1,,,,,,,,
2025/03/12 15:10,取引所現物取引,-19979,C,,,BTC,,,買,指値,0.0018,11100000,-19980,-1,,,,,,,,
2025/03/25 16:14,販売所取引,28254,D,101,,BTC,,,売,,0.0025,11301600,28254,,,,,,,,,
2025/05/08 08:05,取引所レバレッジ取引,2500,E,7002,p-1,BTC_JPY,,決済,売,,,,,,,,,,,,,
`;
const [header, cash, buy, sell] = csv.trimEnd().split('\n') as [string, string, string, string];
const parse = (text: string, accountId = 'gmo') => importCsv(text, { accountId });

describe('GMO Coin settlement statements', () => {
  it('reads spot trades and reports the exact mixed-statement rows requiring review', () => {
    const result = parse(csv);
    expect(result.importer).toMatchObject({
      id: 'gmo-coin.statement.csv.v1',
      format: { status: 'unverified' },
    });
    expect(result.stats).toEqual({ rows: 6, imported: 4, skipped: 1 });
    expect(result.warnings).toMatchObject([{ line: 7, code: 'unsupported_type' }]);
    expect(result.events.map((e) => e.sourceRef)).toEqual(['line 3', 'line 4', 'line 5', 'line 6']);
    expect(result.events[0]).toMatchObject({
      timestamp: '2025-01-03T15:21:00+09:00',
      sent: { asset: 'fiat:JPY', quantity: '29579' },
      received: { asset: 'BTC', quantity: '0.0021' },
    });
    expect(result.events[0]).not.toHaveProperty('fee');
    expect(result.events[1]).toMatchObject({
      id: 'gmo:gmo:exchange:7001',
      received: { asset: 'fiat:JPY', quantity: '12171' },
      fee: { asset: 'fiat:JPY', quantity: '1' },
    });
    expect(result.events[2]).toMatchObject({ sent: { quantity: '19979' } });
    expect(result.events[3]).toMatchObject({
      id: 'gmo:gmo:dealer:101',
      received: { quantity: '28254' },
    });
  });

  it.each(['日本円受渡金額', '約定ID', '授受区分', '送付手数料', '入出金金額'])(
    'rejects repeated %s before writing',
    (column) => {
      expect(() => parse(['GMOコイン', header + ',' + column, sell].join('\n'))).toThrow(
        expect.objectContaining({ code: 'duplicate_csv_column', line: 2, column }),
      );
    },
  );

  it('warns for overlong trade and cash rows while accepting empty trailing fields', () => {
    const result = parse([header, cash + ',extra', sell + ',extra', buy + ',,'].join('\n'));
    expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 0 });
    expect(result.warnings.map((w) => w.line)).toEqual([2, 3]);
    expect(result.events[0]?.sourceRef).toBe('line 4');
  });

  it('counts equivalent executions once, preserves the first source line and scopes IDs by venue', () => {
    const dealer = sell.replace('取引所現物取引', '販売所取引');
    const equivalent = sell.replace('0.001,', '０．００１０,');
    const result = parse([header, sell, equivalent, dealer].join('\n'));
    expect(result.stats).toEqual({ rows: 3, imported: 2, skipped: 1 });
    expect(result.events.map((e) => [e.id, e.sourceRef])).toEqual([
      ['gmo:gmo:exchange:7001', 'line 2'],
      ['gmo:gmo:dealer:7001', 'line 4'],
    ]);
    expect(result.warnings).toMatchObject([{ line: 3, code: 'assumption' }]);
  });

  it.each([sell.replace('0.001,', '0.002,'), sell + ',extra', sell.replace('12170,', '700,')])(
    'withholds conflicting executions in either order and keeps independent trades',
    (other) => {
      for (const repeated of [
        [other, sell],
        [sell, other],
      ]) {
        const result = parse([header, repeated[0], buy, repeated[1], sell].join('\n'));
        expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 0 });
        expect(result.events[0]?.sourceRef).toBe('line 3');
        expect(result.warnings.map((w) => w.line)).toEqual([2, 4, 5]);
      }
    },
  );

  it.each([
    ['送付手数料', '0.0001'],
    ['数量', '１'],
    ['送付先/送付元', 'sample destination'],
    ['トランザクションID', 'example-id'],
    ['授受区分', '送付'],
    ['入出金区分', '出金'],
    ['入出金金額', '-500'],
    ['送付手数料', 'unknown'],
  ])('withholds a spot fill with separate movement evidence in %s', (column, value) => {
    const mixed = sell.split(',');
    mixed[header.split(',').indexOf(column)] = value;
    const result = parse([header, sell, mixed.join(','), buy].join('\n'));
    expect(result.events.map((event) => event.sourceRef)).toEqual(['line 4']);
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [2, 'unrecognized_row'],
      [3, 'unrecognized_row'],
    ]);
    expect(result.warnings[1]?.message).toContain(column);
  });

  it('accepts zero-valued movement fields on a spot row and flags a mixed cash row', () => {
    const trade = sell.split(',');
    const mixedCash = cash.split(',');
    for (const field of ['送付手数料', '数量', '入出金金額'])
      trade[header.split(',').indexOf(field)] = '０.００';
    mixedCash[header.split(',').indexOf('送付手数料')] = '0.001';
    const result = parse([header, trade.join(','), cash, mixedCash.join(',')].join('\n'));
    expect(result.stats).toEqual({ rows: 3, imported: 1, skipped: 1 });
    expect(result.warnings).toMatchObject([{ line: 4, code: 'unrecognized_row' }]);
  });

  it('reconciles both sides for rebates and fees in a full Japanese ledger calculation', () => {
    const chargedBuy = buy
      .replace('-29579', '-29582')
      .replace('29580,-1,', '29580,2,')
      .replace('0.0021,', '0.001,');
    const rebatedSale = sell.replace('12170,', '12174,').replace('12171,1,', '12171,-3,');
    const { events, warnings } = parse([header, chargedBuy, rebatedSale].join('\n'));
    expect(warnings).toEqual([]);
    const report = calculate({ rulePack: jp, taxYear: 2025, events });
    expect(report.issues).toEqual([]);
    expect(
      report.disposals.map((d) => [d.proceeds.toFixed(), d.costBasis.toFixed(), d.gain.toFixed()]),
    ).toEqual([['12174', '29582', '-17408']]);
  });

  it('keeps partial executions distinct and identifies repeated uploads across line changes', () => {
    const secondFill = sell.replace('7001', '7002');
    const ids = (rows: string[], accountId?: string) =>
      parse([header, ...rows].join('\n'), accountId).events.map((e) => e.id);
    expect(ids([sell, secondFill])).toEqual(['gmo:gmo:exchange:7001', 'gmo:gmo:exchange:7002']);
    expect(ids([buy, buy, sell])).toEqual(ids([cash, buy, buy, sell]));
    expect(new Set(ids([buy, buy])).size).toBe(2);
    expect(ids([buy, sell], 'other')).not.toContain(ids([buy, sell])[0]);
  });

  it('handles grouped full-width amounts and distinguishes withheld execution IDs', () => {
    const first = sell.replace('7001', '---').replace(',12170,', ',"１２，１７０",');
    const next = first.replace('2025/02/01', '2025/02/02');
    const result = parse([header, first, next].join('\n'));
    expect(result.warnings).toEqual([]);
    expect(new Set(result.events.map((e) => e.id)).size).toBe(2);
    expect(result.events[0]).toMatchObject({ received: { asset: 'fiat:JPY', quantity: '12171' } });
  });

  it.each([
    [buy.replace('-29579', '-29580'), 'unrecognized_row'],
    [buy.replace('-29579', '29579'), 'unrecognized_row'],
    [buy.replace('0.0021', '-0.0021'), 'invalid_number'],
    [buy.replace('0.0021', 'BTC 0.0021'), 'invalid_number'],
    [buy.replace('2025/01/03', '2025/02/30'), 'invalid_timestamp'],
    [buy.replace('29580,-1,', '29580,wrong,'), 'invalid_number'],
    [buy.replace('BTC,', 'BTC_JPY,'), 'unrecognized_row'],
    [buy.replace('買,', '決済,'), 'unrecognized_row'],
    [buy.replace('29580,-1,,', '29580,-1,100,'), 'unrecognized_row'],
  ])('reports the source line and imports no partial trade for %s', (row, code) => {
    const result = parse([header, cash, row].join('\n'));
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ line: 3, code }]);
  });
});
