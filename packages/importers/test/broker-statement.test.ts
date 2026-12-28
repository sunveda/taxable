import { describe, expect, it } from 'vitest';
import {
  inspectBrokerStatement,
  importCsv,
  parseBrokerStatement,
  UnknownFormatError,
} from '../src';

const header = 'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage';
const sale = 'sale,BTC,0.000000000000000001,2026-09-05,100.00,,noncovered';
const parse = (csv: string) => parseBrokerStatement(csv, 2026);

describe('broker statement CSV', () => {
  it('checks the first problem per record without changing strict import or returning partial sales', () => {
    const text = [
      header,
      sale,
      'sale,"private\nasset",0,2026-01-01,5,,unknown',
      '',
      sale.replace('2026', '2025'),
      sale.replace('noncovered', 'unrecognized'),
      sale + ',extra',
    ].join('\r\n');
    expect(inspectBrokerStatement(text, 2026)).toEqual({
      ok: false,
      issues: [
        { line: 3, code: 'asset' },
        { line: 6, code: 'date_sold' },
        { line: 7, code: 'coverage' },
        { line: 8, code: 'fields' },
      ],
    });
    expect(() => parse(text)).toThrow('Invalid asset identifier.');
    const valid = [header, sale].join('\n');
    expect(inspectBrokerStatement(valid, 2026)).toEqual({ ok: true, lines: parse(valid) });
  });

  it('preserves precision, original lines, blank and zero basis, and aggregate rows', () => {
    const csv = [header, sale, '', 'aggregate,USDC,12.00,,12.00,0,unknown'].join('\r\n');
    const rows = parse('\uFEFF' + csv);
    expect(rows[0]).toMatchObject({
      sourceLine: 2,
      quantity: '0.000000000000000001',
      costBasis: null,
      coverage: 'noncovered',
      basisReported: null,
    });
    expect(rows[1]).toMatchObject({
      sourceLine: 4,
      kind: 'aggregate',
      quantity: '12.00',
      dateSold: null,
      costBasis: '0',
    });
    expect(() => importCsv(csv, { accountId: 'broker' })).toThrow(UnknownFormatError);
  });
  it('accepts reordered columns, independent basis reporting and negative reported proceeds', () => {
    const [row] = parse(
      'basis_reported,coverage,basis_usd,proceeds_usd,date_sold,quantity,asset,kind,date_acquired\n' +
        'yes,noncovered,20,-3.45,2026-01-03,1,"A, B",sale,2024-02-29',
    );
    expect(row).toMatchObject({
      asset: 'A, B',
      proceeds: '-3.45',
      coverage: 'noncovered',
      basisReported: true,
      dateAcquired: '2024-02-29',
    });
  });
  it('bounds a dated acquisition even when aggregate proceeds have no sale date', () => {
    const record = header + ',date_acquired\naggregate,USDC,50000,,50000,,unknown,';
    expect(parse(record + '2026-12-31')[0]?.dateAcquired).toBe('2026-12-31');
    expect(() => parse(record + '2027-01-01')).toThrow(expect.objectContaining({ line: 2 }));
  });
  it.each([
    sale.replace('2026-09-05', '2026-02-29'),
    sale.replace('2026-09-05', '2025-09-05'),
    sale.replace('2026-09-05', ''),
    sale.replace('100.00', 'NaN'),
    sale.replace('100.00', '"10"0'),
    sale.replace('BTC', 'BT"C'),
    sale.replace('noncovered', ''),
    '""',
    sale + ',unexpected',
    sale.replace('0.000000000000000001', '0.0'),
  ])('rejects an invalid row with its source location (%s)', (bad) => {
    expect(() => parse([header, sale, bad].join('\n'))).toThrow(
      expect.objectContaining({ line: 3 }),
    );
  });
  it('rejects missing, duplicate and extra headers, empty and oversized statements', () => {
    for (const csv of [
      header.replace('quantity', 'asset') + '\n' + sale,
      header + ',notes\n' + sale,
      header,
      header + '\n' + Array.from({ length: 1001 }, () => sale).join('\n'),
    ])
      expect(() => parse(csv)).toThrow();
  });
});
