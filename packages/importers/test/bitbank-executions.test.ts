import { describe, expect, it } from 'vitest';
import { importCsv, UnknownFormatError } from '../src';

const header =
  '注文id,取引id,通貨ペア,現物/信用,タイプ,売/買,数量,価格,実現損益,発生手数料,実現手数料,実現利息,m/t,取引日時';
const fill =
  '101,700,sol_jpy,現物,limit,buy,0.0152,21381.1,,-0.064998544,-0.064998544,,maker,2025-03-26 12:55:47';
const read = (rows: string[], accountId = 'bitbank') =>
  importCsv('\ufeff' + [header, ...rows].join('\r\n'), { accountId });

describe('bitbank exchange execution statement', () => {
  it('recognizes two partial executions of the same order and counts each fee once', () => {
    const taker =
      '101,701,sol_jpy,現物,limit,buy,2,21384.5,,51.3228,51.3228,,taker,2025-03-26 12:50:20';
    const result = read([fill, taker]);
    expect(result.importer).toMatchObject({
      id: 'bitbank.executions.csv.v1',
      format: { status: 'unverified' },
    });
    expect(result.warnings).toEqual([]);
    expect(result.events).toEqual([
      {
        id: 'bitbank:execution:bitbank:700',
        accountId: 'bitbank',
        timestamp: '2025-03-26T12:55:47+09:00',
        kind: 'trade',
        sourceRef: 'line 2',
        sent: { asset: 'fiat:JPY', quantity: '324.927721456' },
        received: { asset: 'SOL', quantity: '0.0152' },
      },
      {
        id: 'bitbank:execution:bitbank:701',
        accountId: 'bitbank',
        timestamp: '2025-03-26T12:50:20+09:00',
        kind: 'trade',
        sourceRef: 'line 3',
        sent: { asset: 'fiat:JPY', quantity: '42769' },
        received: { asset: 'SOL', quantity: '2' },
        fee: { asset: 'fiat:JPY', quantity: '51.3228' },
      },
    ]);
    expect(read([taker]).events[0]?.id).toBe(result.events[1]?.id);
    expect(read([taker], 'second').events[0]?.id).not.toBe(result.events[1]?.id);
  });

  it.each([
    ['5', '100', '5'],
    ['0', '100', undefined],
    ['-0.125', '100.125', undefined],
  ])('imports a sale with signed fee %s', (fee, proceeds, charge) => {
    const { events, warnings } = read([
      `101,9007199254740999,bcc_jpy,現物,limit,sell,2,50,,${fee},${fee},,maker,2025-01-01 00:00:01`,
    ]);
    expect(warnings).toEqual([]);
    expect(events[0]).toMatchObject({
      kind: 'trade',
      id: 'bitbank:execution:bitbank:9007199254740999',
      sent: { asset: 'BCH', quantity: '2' },
      received: { asset: 'fiat:JPY', quantity: proceeds },
    });
    expect(events[0]?.kind === 'trade' && events[0].fee?.quantity).toBe(charge);
  });

  it('keeps identical repeats once and warns on every disputed line', () => {
    const other = fill.replace(',700,', ',701,');
    const result = read([other, fill, other, fill.replace('21381.1', '20000')]);
    expect(result.stats).toEqual({ rows: 4, imported: 1, skipped: 1 });
    expect(result.events[0]?.id).toContain(':701');
    expect(result.warnings.map((w) => [w.line, w.code])).toEqual([
      [3, 'unrecognized_row'],
      [4, 'assumption'],
      [5, 'unrecognized_row'],
    ]);
  });

  it.each([
    [',700,', ',,', 'unrecognized_row'],
    ['現物', '信用新規', 'unsupported_type'],
    ['現物', '信用決済', 'unsupported_type'],
    ['sol_jpy', 'sol_btc', 'unsupported_type'],
    [',buy,', ',close,', 'unsupported_type'],
    ['2025-03-26', '2025-02-30', 'invalid_timestamp'],
    ['0.0152', '0', 'invalid_number'],
    ['21381.1', 'oops', 'invalid_number'],
    [',-0.064998544,-0.064998544,', ',0,1,', 'unrecognized_row'],
    [',-0.064998544,-0.064998544,', ',,0,', 'invalid_number'],
    ['21381.1,,', '21381.1,4,', 'unrecognized_row'],
    [',,maker', ',7,maker', 'unrecognized_row'],
  ])('withholds unsupported or inconsistent row %s → %s', (before, after, code) => {
    const result = read([fill.replace(before, after)]);
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ line: 2, code, messageJa: expect.any(String) }]);
  });

  it('does not claim an order history or a truncated fee header', () => {
    expect(() =>
      importCsv('注文id,通貨ペア,タイプ,売/買,数量,価格,注文日時', { accountId: 'x' }),
    ).toThrow(UnknownFormatError);
    expect(() => importCsv(header.replace('実現手数料,', ''), { accountId: 'x' })).toThrow(
      UnknownFormatError,
    );
  });
});

it('rejects repeated execution headings and withholds overflowing fills including clean copies', () => {
  expect(() => importCsv('report\n' + header + ', 実現手数料 ', { accountId: 'venue' })).toThrow(
    /実現手数料/,
  );
  const result = read([fill + ',note', fill, fill.replace(',700,', ',701,') + ','], 'venue');
  expect(result.events.map((event) => event.id)).toEqual(['bitbank:execution:venue:701']);
  expect(result.warnings).toMatchObject([
    { line: 2, code: 'unrecognized_row' },
    { line: 3, code: 'unrecognized_row' },
  ]);
  expect(result.priorEventIdsByLine?.get(2)).toEqual(['bitbank:execution:venue:700']);
  expect(result.priorEventIdsByLine?.get(3)).toEqual(['bitbank:execution:venue:700']);
});
