import { describe, expect, it } from 'vitest';
import {
  decodeText,
  importCsv,
  parseCsvRecords,
  readSourceRows,
  toTable,
  UnknownFormatError,
} from '../src';
import { parseAmount, parseTimestamp } from '../src/values';

it.each(['"1"23', '1"23', '"1" 23', '"1"\t'])(
  'never joins fragments of a malformed quantity %s',
  (quantity) => {
    const text = [
      '"private\rpreamble"',
      'timestamp,type,sent_asset,sent_quantity',
      '2026-01-01T00:00:00Z,withdrawal,BTC,' + quantity,
    ].join('\r\n');
    for (const context of [
      { accountId: 'demo' },
      { accountId: 'demo', importerId: 'svdt.canonical.v1' },
    ]) {
      expect(() => importCsv(text, context)).toThrow(
        expect.objectContaining({ code: 'invalid_csv_quote', line: 4 }),
      );
    }
  },
);

it('rejects a malformed Kraken export without breaking legacy source lookup', () => {
  const input =
    'txid,refid,time,type,asset,amount,fee\nabc,ref,2026-01-01 12:00:00,deposit,XBT,"1"23,0';
  expect(() => importCsv(input, { accountId: 'exchange' })).toThrow(
    expect.objectContaining({ code: 'invalid_csv_quote', line: 2 }),
  );
  const legacy = readSourceRows(
    Uint8Array.from(input, (ch) => ch.charCodeAt(0)),
    'kraken.ledgers.csv.v1',
    'line 2',
  );
  expect(legacy?.rows[0]?.line).toBe(2);
});

it('accepts doubled quotes, delimiters and line breaks inside complete quoted fields', () => {
  const text =
    'timestamp,type,sent_asset,sent_quantity,notes\n2026-01-01T00:00:00Z,withdrawal,BTC,"1.23","a, ""quoted""\nline"';
  expect(importCsv(text, { accountId: 'demo' }).events).toMatchObject([
    { sent: { quantity: '1.23' }, sourceRef: 'line 2' },
  ]);
});

it('reports only accepted canonical rows with derived IDs when requested, without changing events', () => {
  const withdrawal = '2026-01-01T00:00:00Z,withdrawal,BTC,1,BTC,0.01,';
  const text = [
    'timestamp,type,sent_asset,sent_quantity,fee_asset,fee_quantity,id',
    withdrawal,
    withdrawal + 'explicit',
    withdrawal.replace(',1,', ',invalid,'),
    '2026-01-02T00:00:00Z,ignore,,,,,',
    '',
    withdrawal,
    withdrawal.replace(',1,', ',2,'),
  ].join('\n');
  const original = importCsv(text, { accountId: 'test' });
  expect(original).not.toHaveProperty('generatedIdRows');
  const { generatedIdRows, ...checked } = importCsv(text, {
    accountId: 'test',
    trackGeneratedIds: true,
  });
  expect(checked).toEqual(original);
  expect(generatedIdRows).toEqual([{ line: 2 }, { line: 7, firstLine: 2 }, { line: 8 }]);
  expect(checked.events).toHaveLength(8);
  expect(checked.warnings).toHaveLength(1);
});

describe('CSV parsing', () => {
  it('handles quotes, embedded commas and newlines, CRLF, BOM and blank lines', () => {
    const text = '﻿a,b,c\r\n"x, y","multi\nline","say ""hi"""\r\n\r\n1,2,3';
    const records = parseCsvRecords(text);
    expect(records.map((r) => r.fields)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'multi\nline', 'say "hi"'],
      ['1', '2', '3'],
    ]);
    expect(records.map((r) => r.line)).toEqual([1, 2, 5]);
  });

  it.each(['\n', '\r\n', '\r'])('tracks multiline CSV records with separator %j', (eol) => {
    const prefix = ['header', `"quoted${eol}record"`, ''].join(eol);
    expect(parseCsvRecords(prefix + '"closed ""quote"""')).toEqual([
      { line: 1, fields: ['header'] },
      { line: 2, fields: [`quoted${eol}record`] },
      { line: 4, fields: ['closed "quote"'] },
    ]);
    expect(() => parseCsvRecords(prefix + '"unfinished' + eol + 'next,row')).toThrow(
      'Unclosed quoted field in the CSV record starting on line 4.',
    );
    expect(() => parseCsvRecords('"')).toThrow('starting on line 1.');
  });

  it('respects the caller’s header scan limit', () => {
    const records = parseCsvRecords('preamble\ntimestamp,type\n1,fee\n2,fee');
    for (const limit of [-1, 0, 1]) expect(toTable(records, ['timestamp'], limit)).toBeNull();
    expect(toTable(records, ['timestamp'], 2)?.headerLine).toBe(2);
  });

  it('preserves positional source fields and returns no evidence for unresolved references', () => {
    const csv = 'preamble\r\n timestamp ,type,memo,memo,\r\n1,fee,"two\nlines",tail,,extra';
    const bytes = Uint8Array.from(csv, (ch) => ch.charCodeAt(0));
    const read = (ref: string) => readSourceRows(bytes, 'svdt.canonical.v1', ref);
    expect(read('line 3')).toEqual({
      header: [' timestamp ', 'type', 'memo', 'memo', ''],
      rows: [{ line: 3, fields: ['1', 'fee', 'two\nlines', 'tail', '', 'extra'] }],
    });
    for (const ref of ['line 1', 'line 2', 'line 4', 'lines 3,4', 'unresolved']) {
      expect(read(ref)).toBeNull();
    }
    expect(readSourceRows(bytes, 'unknown-importer', 'line 3')).toBeNull();
  });

  it.each(['\r', '\n', '\r\n'])('counts embedded %j once without changing field text', (ending) => {
    const note = ['first', 'second', 'third'].join(ending);
    const records = parseCsvRecords(['a,b', `1,"${note}"`, '', '2,last'].join(ending));
    expect(records.map((record) => record.line)).toEqual([1, 2, 6]);
    expect(records[1]?.fields).toEqual(['1', note]);
  });

  it('keeps existing Kraken fallback IDs while reporting physical source lines', () => {
    const { warnings, events } = importCsv(
      [
        '"export\rnotes"',
        'refid,time,type,asset,amount,fee',
        ',2025-01-01 00:00:00,staking,ETH,1,0',
        'reward,2025-01-02 00:00:00,staking,ETH,2,0',
        'bad,invalid,staking,ETH,3,0',
      ].join('\r\n'),
      { accountId: 'demo' },
    );
    expect(events.map(({ id, sourceRef }) => [id, sourceRef])).toEqual([
      ['kraken:demo:line3:3', 'lines 4'],
      ['kraken:demo:reward:4', 'lines 5'],
    ]);
    expect(warnings).toMatchObject([{ code: 'invalid_timestamp', line: 6 }]);
  });

  it('reports the source line for an ambiguous quantity and imports the valid grouped quantity', () => {
    const csv = [
      'id,timestamp,type,received_asset,received_quantity',
      'invalid,2025-01-01T00:00:00Z,deposit,ETH,"0,25"',
      'valid,2025-01-01T00:00:00Z,deposit,ETH,"1,234.50"',
    ].join('\n');
    const { events, warnings } = importCsv(csv, { accountId: 'wallet' });
    expect(warnings).toEqual([expect.objectContaining({ line: 2, code: 'invalid_number' })]);
    expect(events).toEqual([
      expect.objectContaining({
        id: 'canonical:wallet:valid',
        received: { asset: 'ETH', quantity: '1234.5' },
      }),
    ]);
  });

  it('chooses the more specific complete header even when canonical matches too', () => {
    const csv = [
      'timestamp,type,txid,refid,time,asset,amount,fee',
      '2025-01-01T00:00:00Z,deposit,L1,D1,2025-01-01 00:00:00,ETH,2,0',
    ].join('\n');
    const result = importCsv(csv, { accountId: 'wallet' });
    expect(result.importer.id).toBe('kraken.ledgers.csv.v1');
    expect(result.events).toMatchObject([{ received: { asset: 'ETH', quantity: '2' } }]);
  });

  it('rejects files no importer recognizes', () => {
    expect(() => importCsv('foo,bar\n1,2', { accountId: 'x' })).toThrow(UnknownFormatError);
  });
});

describe('values', () => {
  it.each([
    ['1,234.56', '1234.56'],
    ['$1,234.56', '1234.56'],
    ['€ 1 234.50', '1234.50'],
    ['(1\u202f234.50 €)', '-1234.50'],
    ['- £ 1\u00a0234', '-1234'],
    ['￥ (１０．５)', '-10.5'],
    ['+.5 €', '.5'],
    ['-$5.00', '-5'],
    ['¥1,000', '1000'],
    ['１２３．５', '123.5'],
    ['(12.5)', '-12.5'],
    ['0.5 USD', '0.5'],
    ['1e-8', '1e-8'],
    ['(￥１，２３４．５０)', '-1234.5'],
    ['+1,234.5e-2', '12.345'],
    ['12,345,678.90 USD', '12345678.9'],
  ])('parses amount %s', (raw, expected) => {
    expect(parseAmount(raw)?.equals(expected)).toBe(true);
  });

  it.each([
    '',
    'abc',
    '1.2.3',
    '--1',
    '0,25',
    '０，２５',
    '1234,567',
    '1,,000',
    ',123',
    '123,',
    '1,234.5,6',
    '1e1,000',
    '1$2.50',
    '1,2€34',
    '1 2.50',
    '1.2 345',
    '1e 2',
    '1\n234',
    '1,234 567',
    '1 234,567',
    '$12€',
    '2 1INCH',
    '2 ETH2',
    '2 OP',
  ])('rejects amount %j', (raw) => {
    expect(parseAmount(raw)).toBeNull();
  });

  it.each([
    ['2024-01-15 17:00:00 UTC', 'Z', '2024-01-15T17:00:00Z'],
    ['2024-01-15T17:00:00Z', 'Z', '2024-01-15T17:00:00Z'],
    ['2024-01-15 17:00:00.1234', 'Z', '2024-01-15T17:00:00.123Z'],
    ['2025/01/02 9:05:03', '+09:00', '2025-01-02T09:05:03+09:00'],
    ['2025/1/2 09:05', '+09:00', '2025-01-02T09:05:00+09:00'],
    ['2025-01-02T09:05:03+0900', 'Z', '2025-01-02T09:05:03+09:00'],
  ] as const)('parses timestamp %s', (raw, offset, expected) => {
    expect(parseTimestamp(raw, offset)).toBe(expected);
  });

  it('rejects impossible dates', () => {
    expect(parseTimestamp('2025-13-40 10:00:00', 'Z')).toBeNull();
  });
});

describe('text decoding', () => {
  it('decodes UTF-8 and falls back to Shift_JIS', () => {
    const utf8 = new Uint8Array([229, 143, 150, 229, 188, 149, 230, 151, 165, 230, 153, 130]);
    expect(decodeText(utf8)).toEqual({ text: '取引日時', encoding: 'utf-8' });
    const sjis = new Uint8Array([
      142, 230, 136, 248, 147, 250, 142, 158, 44, 142, 230, 136, 248, 142, 237, 149, 202, 10,
    ]);
    expect(decodeText(sjis)).toEqual({ text: '取引日時,取引種別\n', encoding: 'shift_jis' });
  });
});
