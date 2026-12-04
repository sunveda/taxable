import { importCsv, readSourceRows } from '@svdt/importers';
import { hash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkSourceCsv } from '../src/report-source-csv';

const header = [' timestamp ', 'type', 'memo', 'memo', ''];
const rows = [
  { line: 4, fields: ['t1', 'trade', 'first\r\nsecond', '0.100000000000000001', ''] },
  { line: 7, fields: ['t3', 'trade', 'quoted, field', '', ''] },
];
const csv = Buffer.from(
  '\uFEFF"export\rpreamble"\r\n' +
    header.join(',') +
    '\r\nt1,trade,"first\r\nsecond",0.100000000000000001,\r\nt2,fee,other,,\r\nt3,trade,"quoted, field",,',
);
const evidence = {
  eventId: 'exchange:account:t1',
  importId: '4be877df-a807-4dd7-ab72-610fdfe34bb3',
  filename: 'original.csv',
  sha256: hash('sha256', csv),
  sourceRows: { header, rows },
};

describe('check the CSV behind a saved figure offline', () => {
  it('checks exact bytes and positional fields for nonconsecutive physical records', () => {
    expect(checkSourceCsv(evidence, csv)).toEqual({
      sha256: evidence.sha256,
      rowCount: 2,
      recordStartLines: [4, 7],
    });
    expect(checkSourceCsv({ ...evidence, figure: { path: '/income/0/value' } }, csv)).toEqual({
      sha256: evidence.sha256,
      rowCount: 2,
      recordStartLines: [4, 7],
    });
  });

  it('verifies physical Kraken reward evidence while retaining its historical fallback ID', () => {
    const original = Buffer.from(
      '"export\rnotes"\r\nrefid,time,type,asset,amount,fee\r\nreward,2025-01-02 00:00:00,staking,ETH,2,0',
    );
    const imported = importCsv(original.toString(), { accountId: 'demo' });
    const event = imported.events[0]!;
    expect(event.id).toBe('kraken:demo:reward:3');
    expect(event.sourceRef).toBe('lines 4');
    const sourceRows = readSourceRows(original, imported.importer.id, event.sourceRef);
    expect(sourceRows?.rows).toEqual([
      { line: 4, fields: ['reward', '2025-01-02 00:00:00', 'staking', 'ETH', '2', '0'] },
    ]);
    const exported = {
      ...evidence,
      sha256: hash('sha256', original),
      eventId: event.id,
      sourceRows,
    };
    expect(checkSourceCsv(exported, original).recordStartLines).toEqual([4]);
  });

  it('checks the archived importer’s own header when the file contains two recognized headers', () => {
    const original = Buffer.from(
      'timestamp,type\ntxid,refid,time,type,asset,amount,fee\nL1,D1,2025-01-01 00:00:00,deposit,ETH,2,0',
    );
    const recorded = {
      ...evidence,
      importerId: 'kraken.ledgers.csv.v1',
      sha256: hash('sha256', original),
      sourceRows: readSourceRows(original, 'kraken.ledgers.csv.v1', 'line 3')!,
    };
    expect(checkSourceCsv(recorded, original).recordStartLines).toEqual([3]);
    expect(() => checkSourceCsv(recorded, original, 'svdt.canonical.v1')).toThrow(
      /expected importer/,
    );
    const wrongHeader = {
      ...recorded,
      sourceRows: { ...recorded.sourceRows, header: ['timestamp', 'type'] },
    };
    expect(() => checkSourceCsv(wrongHeader, original)).toThrow(/header/);
    expect(() =>
      checkSourceCsv({ ...recorded, importerId: 'future.unknown.v1' }, original),
    ).toThrow(/importer/);
  });

  it('detects changed file bytes even when the decoded records are identical', () => {
    expect(() => checkSourceCsv(evidence, csv.subarray(3))).toThrow('SHA-256');
  });

  it.each([
    { header: ['renamed', ...header.slice(1)], rows },
    { header, rows: [{ line: 5, fields: rows[0]!.fields }] },
    { header, rows: [{ ...rows[0]!, fields: ['t1', 'trade', 'changed', '', ''] }] },
    { header, rows: [rows[0], rows[0]] },
    { header, rows: [] },
  ])('rejects evidence with unmatched headers, fields or record starts', (sourceRows) => {
    expect(() => checkSourceCsv({ ...evidence, sourceRows }, csv)).toThrow();
  });

  it('uses the original Shift_JIS bytes and decodes Japanese source cells', () => {
    const original = Buffer.concat([
      Buffer.from('timestamp,type,memo\r\nt1,fee,'),
      Buffer.from([0x89, 0x7e]),
    ]);
    const sha256 = hash('sha256', original);
    expect(
      checkSourceCsv(
        {
          ...evidence,
          sha256,
          sourceRows: {
            header: ['timestamp', 'type', 'memo'],
            rows: [{ line: 2, fields: ['t1', 'fee', '円'] }],
          },
        },
        original,
      ),
    ).toEqual({ sha256, rowCount: 1, recordStartLines: [2] });
  });
});
