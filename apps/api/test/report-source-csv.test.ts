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
  it('retains the original SBI funding header and physical execution line in saved evidence', () => {
    const head =
      '約定日時,取引番号,取引区分,銘柄,注文先（自己または委託の別）,売買,数量,約定レート,建玉損益,建玉損益（円）,取引手数料,ファンディングレート（円）,決済損益（円）,円転レート';
    const row = '2025/1/1 0:01:02,90071992547409931,現物,BTC/JPY,自己,買,0.002,8000000,,,0,,,';
    const original = Buffer.from(['preamble', head, row].join('\n'));
    const type = 'sbi-vc.trade-record.csv.v1';
    const sourceRows = readSourceRows(original, type, 'line 3');
    expect(sourceRows?.header).toEqual(head.split(','));
    const saved = { ...evidence, sha256: hash('sha256', original), sourceRows };
    expect(checkSourceCsv(saved, original, type).recordStartLines).toEqual([3]);
    expect(() => checkSourceCsv(saved, original, 'bittrade.brokerage.csv.v1')).toThrow(/header/);
  });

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

  it('reports populated columns past the header only on verified physical records, even without an importer ID', () => {
    const original = Buffer.from(
      [
        'timestamp,type,memo',
        't1,trade,"two',
        'lines", ,234,567',
        't2,trade,1,234',
        't3,trade,"1,234", ,',
        't4,trade,1,0',
      ].join('\n'),
    );
    const sourceRows = readSourceRows(original, 'svdt.canonical.v1', 'lines 2,5,6')!;
    const saved = { ...evidence, sha256: hash('sha256', original), sourceRows };
    const result = checkSourceCsv(saved, original);
    expect(result.recordStartLines).toEqual([2, 5, 6]);
    expect(result.reviewWarnings).toEqual([
      { line: 2, code: 'csv_extra_values', message: expect.stringContaining('Column 5 ') },
      { line: 6, code: 'csv_extra_values', message: expect.stringContaining('Column 4 ') },
    ]);
    expect(checkSourceCsv(saved, original, 'svdt.canonical.v1').reviewWarnings).toEqual(
      result.reviewWarnings,
    );
    sourceRows.rows[0]!.fields.pop();
    expect(() => checkSourceCsv(saved, original)).toThrow(/fields/);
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

  it.each([
    {
      importerId: 'coinbase.transactions.csv.v2',
      columns: 'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Notes',
      flagged: '2025-01-01T00:00:00Z,Convert,ETH,1,USD,Converted 1 ETH to 1 234 SOL',
      ordinary: '2025-01-01T00:00:00Z,Convert,ETH,1,USD,Converted 1 ETH to 2 SOL',
      code: 'coinbase_conversion_note',
    },
    {
      importerId: 'coinbase.transactions.csv.v2',
      columns: 'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal',
      flagged: '2025-01-01T00:00:00Z,Rewards Income,ETH,2,,0',
      ordinary: '2025-01-01T00:00:00Z,Rewards Income,ETH,2,USD,0',
      code: 'coinbase_missing_valuation_currency',
    },
    {
      importerId: 'jp.industry-standard.csv.v1',
      columns: '取引日時,取引種別,増加通貨名, 増加数量 ,減少通貨名,減少数量',
      flagged: '2025/01/01 12:00:00,受取,ETH,－０．２,,',
      ordinary: '2025/01/02 12:00:00,送付,ETH,-0,ETH,-1',
      code: 'jp_negative_increase',
    },
    {
      importerId: 'jp.industry-standard.csv.v1',
      columns: '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,増加数量',
      flagged: '2025/01/01 12:00:00,受取,ETH,1,,,-2',
      ordinary: '2025/01/02 12:00:00,送付,ETH,0,ETH,-1,0',
      code: 'jp_ambiguous_increase',
    },
    {
      importerId: 'bitflyer.trade-history.csv.v1',
      columns: '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,備考',
      flagged: '2025/01/01 12:00:00,送付,BTC,-1,,,AssetLock Start',
      ordinary: '2025/01/02 12:00:00,受取,BTC,1,,,',
      code: 'bitflyer_asset_lock',
    },
  ])(
    'reports review notes for verified, selected $importerId rows',
    ({ importerId, columns, flagged, ordinary, code }) => {
      const original = Buffer.from(
        ['"export\rnotes"', columns, flagged, ordinary, flagged].join('\r\n'),
      );
      const source = {
        ...evidence,
        sha256: hash('sha256', original),
        sourceRows: readSourceRows(original, importerId, 'lines 4, 5'),
      };
      const recorded = checkSourceCsv({ ...source, importerId }, original);
      expect(recorded.recordStartLines).toEqual([4, 5]);
      expect(recorded).toMatchObject({
        reviewWarnings: [{ line: 4, code, message: expect.any(String) }],
      });
      expect(checkSourceCsv(source, original, importerId)).toEqual(recorded);
      expect(checkSourceCsv(source, original)).not.toHaveProperty('reviewWarnings');
      expect(
        checkSourceCsv(
          {
            ...source,
            importerId,
            sourceRows: readSourceRows(original, importerId, 'line 5'),
          },
          original,
        ),
      ).not.toHaveProperty('reviewWarnings');
    },
  );

  it('flags either duplicate bitFlyer remarks column for manual review', () => {
    const importerId = 'bitflyer.trade-history.csv.v1';
    const columns = '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,備考, 備考 ';
    const row = '2025/01/01 12:00:00,送付,BTC,-1,,,';
    const original = Buffer.from(
      [columns, row + 'usual,AssetLock Start', row + 'AssetLock End,usual', row + ',usual'].join(
        '\n',
      ),
    );
    const originalRows = readSourceRows(original, importerId, 'lines 2, 3, 4');
    const result = checkSourceCsv(
      {
        ...evidence,
        importerId,
        sha256: hash('sha256', original),
        sourceRows: originalRows,
      },
      original,
    );
    expect(result.recordStartLines).toEqual([2, 3, 4]);
    expect(result.reviewWarnings?.map(({ line, code }) => [line, code])).toEqual([
      [2, 'bitflyer_ambiguous_remarks'],
      [3, 'bitflyer_ambiguous_remarks'],
    ]);
  });

  it('reports conflicting units only on verified Coinbase lines that use those amounts', () => {
    const importerId = 'coinbase.transactions.csv.v2';
    const rows = [
      'Rewards Income,ETH,2 BTC,USD,,12 CAD,,',
      'Buy,ETH,1,JPY,,100 USD,,',
      'Sell,BTC,1 xbt,USD,,42,1 EUR,',
      'Convert,,1 CAD,USD,10,,,Converted 1 BTC to 2 ETH',
      'Receive,ETH,2,USD,20 JPY,40 USD,,',
      'Deposit,JPY,2 USD,JPY,,400,,',
    ];
    const original = Buffer.from(
      [
        '"export\rnotes"',
        'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Fees and/or Spread,Notes',
        ...rows.map((row) => '2025-01-01T00:00:00Z,' + row),
      ].join('\r\n'),
    );
    const archived = {
      ...evidence,
      importerId,
      sha256: hash('sha256', original),
      sourceRows: readSourceRows(original, importerId, 'lines 4, 5, 6, 7, 8, 9'),
    };
    const verified = checkSourceCsv(archived, original);
    expect(verified.reviewWarnings?.map(({ line, code }) => [line, code])).toEqual(
      [4, 4, 5, 6, 7].map((line) => [line, 'coinbase_amount_unit_conflict']),
    );
    for (const [index, text] of [
      'Quantity Transacted',
      'Subtotal',
      'Subtotal',
      'Fees and/or Spread',
      'Notes',
    ].entries())
      expect(verified.reviewWarnings?.[index]?.message).toContain(text);
    expect(
      checkSourceCsv(
        { ...archived, sourceRows: readSourceRows(original, importerId, 'lines 8, 9') },
        original,
      ),
    ).not.toHaveProperty('reviewWarnings');
  });

  it.each([
    ['ID, ID ,ID,Memo,Memo', 'ID', true],
    ['Asset, Asset ,ID, ID ', 'Asset, ID', false],
    ['Memo,Memo,,', '', true],
  ])('checks archived Coinbase rows with repeated headings %s', (extra, repeated, unitConflict) => {
    const importerId = 'coinbase.transactions.csv.v2';
    const columns = 'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,' + extra;
    const row = '2025-01-01T00:00:00Z,Rewards Income,ETH,2 BTC,USD,';
    const original = Buffer.from(['"export\rnotes"', columns, row, row].join('\r\n'));
    const sourceRows = readSourceRows(original, importerId, 'lines 4, 5');
    const archived = { ...evidence, sha256: hash('sha256', original), sourceRows };
    const { reviewWarnings } = checkSourceCsv(archived, original, importerId);
    expect(reviewWarnings).toEqual([
      ...(repeated
        ? [
            {
              line: 3,
              code: 'coinbase_duplicate_columns',
              message: expect.stringContaining(repeated),
            },
          ]
        : []),
      ...(unitConflict
        ? [4, 5].map((line) => ({
            line,
            code: 'coinbase_amount_unit_conflict',
            message: expect.stringContaining('BTC'),
          }))
        : []),
    ]);
    expect(checkSourceCsv(archived, original)).not.toHaveProperty('reviewWarnings');
  });

  it.each([
    ['Buy', 'Notes', 'Quantity Transacted,Fees and/or Spread,Subtotal'],
    ['Buy', 'Subtotal', 'Quantity Transacted,Fees and/or Spread'],
    ['Buy', 'Asset', 'Fees and/or Spread,Subtotal'],
    ['Buy', 'Price Currency', 'Quantity Transacted'],
    ['Buy', 'Transaction Type', ''],
    ['Deposit', 'Asset', ''],
    ['Withdrawal', 'Asset', ''],
    ['Convert', 'Subtotal', 'Fees and/or Spread'],
  ])('keeps independent %s comparisons when %s repeats', (kind, repeated, fields) => {
    const importerId = 'coinbase.transactions.csv.v2';
    const columns =
      'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Fees and/or Spread,Notes,';
    const row = [
      '2025-01-01T00:00:00Z',
      kind,
      'ETH',
      '2 SOL',
      'USD',
      '5 EUR',
      '10 EUR',
      '1 CAD',
      'Converted 2 ETH to 1 BTC',
      'other',
    ];
    const original = Buffer.from([columns + repeated, row.join(',')].join('\n'));
    const sourceRows = readSourceRows(original, importerId, 'line 2');
    const { reviewWarnings } = checkSourceCsv(
      {
        ...evidence,
        importerId,
        sha256: hash('sha256', original),
        sourceRows,
      },
      original,
    );
    expect(reviewWarnings?.map(({ message }) => message.split(' states ')[0]).slice(1)).toEqual(
      fields ? fields.split(',') : [],
    );
    expect(reviewWarnings?.[0]).toMatchObject({ line: 1, code: 'coinbase_duplicate_columns' });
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
