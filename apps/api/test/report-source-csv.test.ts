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
