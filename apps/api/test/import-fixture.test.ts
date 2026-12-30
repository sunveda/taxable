import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { compareFixture } from '../src/import-fixture';

// These pairs are synthetic. They exercise the comparison, not exchange verification.
const kraken = [
  'txid,refid,time,type,asset,amount,fee',
  'private1,privateA,2025-02-01 12:00:00,trade,ZUSD,-76543,3',
  'private2,privateA,2025-02-01 12:00:00,trade,XXBT,1,0',
  'private3,privateB,2025-02-02 12:00:00,withdrawal,XXBT,-1,0.001',
].join('\n');
const example = kraken
  .replaceAll('private', 'demo')
  .replaceAll('76543', '1000')
  .replaceAll('2025', '2024');
const coinbase = [
  '"private report\nname"',
  'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Fees and/or Spread,Notes',
  'private1,2025-01-01T00:00:00Z,Buy,BTC,2,USD,10,20,0,"private note"',
  'private2,invalid,Buy,BTC,2,USD,10,20,0,private',
].join('\r\n');
const jp = [
  '取引日時,取引種別,取引形態,通貨ペア,増加通貨名,増加数量,減少通貨名,減少数量,約定代金,約定価格,手数料通貨,手数料数量,送付元アドレス,送付先アドレス,登録番号,社名,備考',
  '2025/03/01 12:00:00,送金,,,,,BTC,0.002,,,BTC,0.0005,,privateAddress,,,',
].join('\n');
const bitflyer = [
  '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,手数料,備考',
  '2025/01/04 12:00:00,受取,BTC,3,,,,private',
].join('\n');
const compare = (a: string, b: string) => compareFixture(Buffer.from(a), Buffer.from(b));
it.each([
  ['kraken.ledgers.csv.v1', kraken, example, 3],
  ['coinbase.transactions.csv.v2', coinbase, coinbase.replaceAll('private', 'demo'), 1],
  ['jp.industry-standard.csv.v1', jp, jp.replace('privateAddress', 'demo'), 2],
  ['bitflyer.trade-history.csv.v1', bitflyer, bitflyer.replace('private', 'demo'), 1],
] as const)(
  'matches synthetic %s without certifying or printing the source',
  (importer, source, candidate, events) => {
    const result = compare(source, candidate);
    expect(result).toEqual({
      status: 'structure_match',
      importer,
      rows: importer.startsWith('kraken') ? 3 : importer.startsWith('coinbase') ? 2 : 1,
      events,
      warnings: importer.startsWith('coinbase') ? 1 : 0,
      privacyReviewed: false,
    });
  },
);
it('accepts shifted dates while preserving the order and ties of normalized instants', () => {
  for (const date of ['2024-02-01', '2024-01-31']) {
    expect(compare(kraken, example.replace('2024-02-02', date))).toMatchObject({
      reason: 'chronology',
    });
  }
  const sameTime = example.replace('2024-02-02 12:00:00', '2024-02-02T21:00:00+09:00');
  expect(compare(kraken, sameTime).status).toBe('structure_match');
});
it('distinguishes changed encodings and rejects damaged or unsupported data', () => {
  const jpPreamble = Buffer.from([0x82, 0xa0, 10]); // あ followed by a newline
  const source = Buffer.concat([jpPreamble, Buffer.from(kraken)]);
  expect(compareFixture(source, Buffer.from('あ\n' + example))).toMatchObject({
    reason: 'encoding',
  });
  expect(compareFixture(source, Buffer.concat([jpPreamble, Buffer.from(example)]))).toMatchObject({
    status: 'structure_match',
  });
  expect(compareFixture(source, Buffer.from('demo\0\n' + example))).toEqual({ status: 'invalid' });
  const canonical =
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id\n2025-01-01T00:00:00Z,trade,USD,10,BTC,1,,,private';
  expect(compare(canonical, canonical.replace('private', 'demo'))).toEqual({ status: 'invalid' });
});
it('catches changed grouping, fees, warning types and shifts in physical lines', () => {
  expect(compare(kraken, example.replace('demo2,demoA', 'demo2,demoC')).status).toBe('different');
  expect(compare(kraken, example.replace('-1000,3', '-1000,0'))).toMatchObject({
    status: 'different',
    reason: 'events',
  });
  expect(compare(kraken, example.replace('withdrawal,XXBT', 'withdrawal,XETH'))).toMatchObject({
    reason: 'events',
  });
  expect(
    compare(
      coinbase,
      coinbase.replace('invalid,Buy,BTC,2', '2024-01-01T00:00:00Z,Buy,BTC,invalid'),
    ),
  ).toMatchObject({ reason: 'warnings' });
  expect(compare(coinbase, coinbase.replace('private report\nname', 'redacted'))).toMatchObject({
    reason: 'layout',
  });
  expect(compare(kraken, example.replace('txid,refid', 'refid,txid'))).toMatchObject({
    reason: 'header',
  });
  expect(compare(kraken, example.replace('demo3,', ' ,'))).toMatchObject({ reason: 'layout' });
  expect(compare(kraken, bitflyer)).toMatchObject({ reason: 'importer' });
});
it('rejects an unchanged body, unsupported formats, malformed input and pairs with no imported events', () => {
  for (const [a, b] of [
    [kraken, kraken.replaceAll('\n', '\r\n')],
    [coinbase, coinbase.replace('private report', 'changed')],
    [kraken, '"private'],
    [kraken, 'private'],
    [kraken, kraken.split('\n')[0]!],
    [kraken, kraken.replaceAll('2025-02', '????-12')],
  ] as const) {
    expect(compare(a, b).status).toBe('invalid');
  }
});
const locate = (a: string, b: string) =>
  compareFixture(Buffer.from(a), Buffer.from(b), { locate: true });

it('locates CSV fields and starting lines without confusing records with physical lines', () => {
  expect(locate(coinbase, coinbase.replace('private report\nname', 'demo'))).toEqual({
    status: 'different',
    reason: 'layout',
    at: { record: 2, originalLine: 3, candidateLine: 2 },
  });
  expect(locate(kraken, example.replace('txid,refid', 'refid,txid'))).toEqual({
    status: 'different',
    reason: 'header',
    at: { originalLine: 1, candidateLine: 1, column: 1 },
  });
  expect(locate(kraken, example.replace('demo3,', ' ,'))).toEqual({
    status: 'different',
    reason: 'layout',
    at: { record: 4, originalLine: 4, candidateLine: 4, column: 1 },
  });
  expect(locate(kraken, example + '\nstray')).toEqual({
    status: 'different',
    reason: 'layout',
    at: { originalRecords: 4, candidateRecords: 5 },
  });
});

it('shows only numeric positions for changed warning codes and missing entries', () => {
  expect(
    locate(coinbase, coinbase.replace('invalid,Buy,BTC,2', '2024-01-01T00:00:00Z,Buy,BTC,invalid')),
  ).toEqual({
    status: 'different',
    reason: 'warnings',
    at: { warning: 1, originalLine: 5, candidateLine: 5 },
  });
  expect(locate(coinbase, coinbase.replace('invalid,Buy', '2024-01-01T00:00:00Z,Buy'))).toEqual({
    status: 'different',
    reason: 'warnings',
    at: { warning: 1, originalLine: 5 },
  });
});

it('identifies the changed event and a concrete ordering or tie conflict, including grouped lines', () => {
  expect(locate(kraken, example.replace('-1000,3', '-1000,0'))).toEqual({
    status: 'different',
    reason: 'events',
    at: { event: 1, originalLines: [2, 3], candidateLines: [2, 3] },
  });
  for (const day of ['2024-02-01', '2024-01-31']) {
    const result = locate(kraken, example.replace('2024-02-02', day));
    expect(result).toEqual({
      status: 'different',
      reason: 'chronology',
      at: {
        event: day === '2024-02-01' ? 2 : 1,
        relatedEvent: day === '2024-02-01' ? 1 : 2,
        originalLines: day === '2024-02-01' ? [4] : [2, 3],
        relatedLines: day === '2024-02-01' ? [2, 3] : [4],
      },
    });
  }
});

it('locates a missing staking pair without printing transaction identifiers', () => {
  const source =
    kraken +
    '\nprivate4,z,2025-02-03 10:00:00,withdrawal,DOT,-10,0\nprivate5,y,2025-02-03 10:01:00,deposit,DOT.S,10,0';
  expect(locate(source, source.replace('DOT.S,10', 'DOT.S,5'))).toEqual({
    status: 'different',
    reason: 'staking',
    at: { pair: 1, originalLines: [5, 6] },
  });
});

it('keeps matching, invalid and file-wide receipts unchanged in location mode', () => {
  for (const [a, b] of [
    [kraken, example],
    [kraken, kraken],
    [kraken, bitflyer],
    ['', example],
  ] as const) {
    expect(locate(a, b)).toStrictEqual(compare(a, b));
  }
});

it('distinguishes a change in unmatched staking diagnostics from a missing pair', () => {
  const source =
    kraken +
    '\nprivate4,z,2025-02-03 10:00:00,withdrawal,DOT,-10,0\nprivate5,y,2025-02-03 10:01:00,deposit,DOT.S,5,0';
  expect(locate(source, source.replace('2025-02-03 10:01:00', '2025-03-03 10:01:00'))).toEqual({
    status: 'different',
    reason: 'staking',
    at: { unmatched: 1, originalLine: 6, candidateLine: 6 },
  });
});

const scan = (a: string, b: string, locate = false) =>
  compareFixture(Buffer.from(a), Buffer.from(b), { checkRedaction: true, locate });

it('finds a moved ID even in an unrelated column without printing its value', () => {
  const left = kraken
    .split('\n')
    .map((row, i) => row + (i ? ',padding' : ',Other'))
    .join('\n');
  const right = left.replaceAll('private', 'demo').replace(/padding$/, '  ＰＲＩＶＡＴＥ１ ');
  expect(compare(left, right).status).toBe('structure_match');
  expect(scan(left, right)).toStrictEqual({
    status: 'review_required',
    checkedCells: 6,
    retainedCells: 1,
    privacyReviewed: false,
  });
  expect(scan(left, right, true)).toStrictEqual({
    status: 'review_required',
    checkedCells: 6,
    retainedCells: 1,
    privacyReviewed: false,
    at: { originalLine: 2, originalColumn: 1, candidateLine: 4, candidateColumn: 8 },
  });
});

it('counts each retained candidate cell once and points to the first matching original', () => {
  const right = example.replaceAll('demoA', 'privateA');
  expect(scan(kraken, right, true)).toEqual({
    status: 'review_required',
    checkedCells: 6,
    retainedCells: 2,
    privacyReviewed: false,
    at: { originalLine: 2, originalColumn: 2, candidateLine: 2, candidateColumn: 2 },
  });
  expect(scan(kraken, example)).toEqual({
    ...compare(kraken, example),
    checkedCells: 6,
    retainedCells: 0,
  });
});

it('pages retained positions in candidate order without changing the first location or counts', () => {
  const source = kraken
    .split('\n')
    .map(
      (line, index) =>
        line +
        Array.from({ length: 14 }, (_, i) => ',' + (index ? 'padding' : 'Other' + i)).join(''),
    )
    .join('\n');
  const copy = source.replaceAll('private', 'demo').replaceAll('padding', ' ＰＲＩＶＡＴＥＡ ');
  const all = Array.from({ length: 42 }, (_, i) => ({
    originalLine: 2,
    originalColumn: 2,
    candidateLine: 2 + Math.floor(i / 14),
    candidateColumn: 8 + (i % 14),
  }));
  for (const start of [1, 21, 23, 41, 42]) {
    expect(
      compareFixture(Buffer.from(source), Buffer.from(copy), {
        checkRedaction: true,
        locate: true,
        retainedFrom: start,
      }),
    ).toStrictEqual({
      status: 'review_required',
      checkedCells: 6,
      retainedCells: 42,
      privacyReviewed: false,
      at: all[0],
      retainedLocations: all.slice(start - 1, start + 19),
      nextRetained: start + 20 <= 42 ? start + 20 : null,
    });
  }
  for (const retainedFrom of [0, -1, 1.1, NaN, 43, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      compareFixture(Buffer.from(source), Buffer.from(copy), {
        checkRedaction: true,
        retainedFrom,
      }),
    ).toStrictEqual({ status: 'invalid' });
  }
  expect(compareFixture(Buffer.from(source), Buffer.from(copy), { retainedFrom: 1 })).toStrictEqual(
    { status: 'invalid' },
  );
});

it('lists physical record starts for the preamble and rejected rows without revealing content', () => {
  const right = coinbase.replace('private1', 'demo1');
  expect(
    compareFixture(Buffer.from(coinbase), Buffer.from(right), {
      checkRedaction: true,
      retainedFrom: 1,
    }),
  ).toStrictEqual({
    status: 'review_required',
    checkedCells: 5,
    retainedCells: 4,
    privacyReviewed: false,
    retainedLocations: [
      [1, 1],
      [4, 10],
      [5, 1],
      [5, 10],
    ].map(([line, column]) => ({
      originalLine: line,
      originalColumn: column,
      candidateLine: line,
      candidateColumn: column,
    })),
    nextRetained: null,
  });
});

it('keeps clean scans and structural errors distinct from out-of-range pages', () => {
  const list = (candidate: string, retainedFrom: number) =>
    compareFixture(Buffer.from(kraken), Buffer.from(candidate), {
      checkRedaction: true,
      retainedFrom,
    });
  expect(list(example, 1)).toStrictEqual(scan(kraken, example));
  expect(list(example, 2)).toStrictEqual({ status: 'invalid' });
  const split = example.replace('demoA', 'split');
  expect(list(split, 21)).toStrictEqual({ status: 'different', reason: 'identifiers' });
});

it('checks multiline preambles, notes and IDs even on rejected rows', () => {
  const right = coinbase
    .replaceAll('private', 'demo')
    .replace('demo report', 'PRIVATE   REPORT')
    .replace('demo2', 'private2')
    .replace('demo note', 'private note');
  expect(scan(coinbase, right, true)).toEqual({
    status: 'review_required',
    checkedCells: 5,
    retainedCells: 3,
    privacyReviewed: false,
    at: { originalLine: 1, originalColumn: 1, candidateLine: 1, candidateColumn: 1 },
  });
});

it('flags Japanese addresses, remarks and spaced order ID headings', () => {
  expect(scan(jp, jp.replace('2025', '2024'), true)).toEqual({
    status: 'review_required',
    checkedCells: 1,
    retainedCells: 1,
    privacyReviewed: false,
    at: { originalLine: 2, originalColumn: 14, candidateLine: 2, candidateColumn: 14 },
  });
  const source = bitflyer.replace('備考', '注文　ＩＤ,備考').replace('private', 'private7,private');
  expect(scan(source, source.replace('private7', 'demo7'))).toMatchObject({
    status: 'review_required',
    checkedCells: 2,
    retainedCells: 1,
  });
  expect(scan(source, source.replace(/private$/, 'demo'), true)).toMatchObject({
    status: 'review_required',
    at: { originalColumn: 8, candidateColumn: 8 },
  });
});
it('reports zero checked cells explicitly and preserves invalid and mismatch handling', () => {
  const left = bitflyer.replace('private', '');
  expect(scan(left, left.replace('2025', '2024'))).toMatchObject({
    status: 'structure_match',
    checkedCells: 0,
    retainedCells: 0,
    privacyReviewed: false,
  });
  expect(scan(kraken, kraken)).toEqual({ status: 'invalid' });
  expect(scan(kraken, example.replace('-1000,3', '-1000,0'))).toEqual({
    status: 'different',
    reason: 'events',
  });
});

const gemini = [
  'private report',
  'Date,Time (UTC),Type,Symbol,Specification,USD Amount USD,Fee (USD) USD,BTC Amount BTC,Fee (BTC) BTC,Trade ID,Order ID,Tx Hash,Deposit Tx Output,API Session',
  '2025-02-01,08:10:20.014,Buy,BTCUSD,Exchange,"($1,234.56)",($1.12),0.01 BTC,,private-1,order-9,,,private session',
  '2025-02-01,08:10:21.014,Buy,BTCUSD,Exchange,($80),($1),0.02 BTC,,private-2,order-9,,,private session',
  '2025-02-02,08:10:21.014,Credit,BTC,Deposit,,,0.02 BTC,,,,private0123456789,0,',
  '2025-02-02,08:10:21.014,Credit,BTC,Deposit,,,0.01 BTC,,,,private0123456789,1,',
].join('\r\n');
const geminiCopy = gemini.replaceAll('private', 'fictitious').replaceAll('order-9', 'order-5');
const binance = [
  'User_Id,Time,Category,Operation,Order_Id,Transaction_Id,Primary_Asset,Realized_Amount_For_Primary_Asset,Quote_Asset,Realized_Amount_For_Quote_Asset,Fee_Asset,Realized_Amount_For_Fee_Asset,Payment_Method,Withdrawal_Method,Additional_Note',
  'private-user,2025-01-01 03:00:00.019 UTC,Deposit,Deposit,NULL,private-tx1,BTC,1,,,,,private-payment,,"private note,\ncontinued"',
  'private-user,2025-01-02 03:00:00.019 UTC,Withdrawal,Withdrawal,NULL,private-tx2,BTC,-0.5,,,,,,private-method,',
].join('\n');
const binanceCopy = binance.replaceAll('private', 'masked');

it('accepts Gemini fills and transfer outputs with a shared hash while scanning private fields', () => {
  expect(scan(gemini, geminiCopy)).toStrictEqual({
    status: 'structure_match',
    importer: 'gemini.exchange.csv.v1',
    rows: 4,
    events: 4,
    warnings: 0,
    checkedCells: 9,
    retainedCells: 0,
    privacyReviewed: false,
  });
  expect(
    scan(
      gemini,
      geminiCopy
        .replace('fictitious session', 'private session')
        .replace('fictitious-2', 'private-2'),
      true,
    ),
  ).toStrictEqual({
    status: 'review_required',
    checkedCells: 9,
    retainedCells: 2,
    privacyReviewed: false,
    at: { originalLine: 3, originalColumn: 14, candidateLine: 3, candidateColumn: 14 },
  });
});

it('distinguishes Gemini split orders, collapsed orders and a changed transfer grouping', () => {
  const changed = geminiCopy.replace('order-5', 'other');
  expect(compare(gemini, changed)).toStrictEqual({ status: 'different', reason: 'identifiers' });
  expect(compare(changed, gemini)).toStrictEqual({ status: 'different', reason: 'identifiers' });
  expect(
    compareFixture(
      Buffer.from(gemini),
      Buffer.from(geminiCopy.replace('fictitious0123456789', 'another0123456789')),
      { locate: true },
    ),
  ).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: { originalLine: 6, candidateLine: 6, column: 12 },
  });
});

it.each(['Id', 'ID'])(
  'checks Binance.US %s aliases, multiline notes and payment details without counting NULL placeholders',
  (suffix) => {
    const left = binance.replaceAll('_Id', '_' + suffix);
    const right = binanceCopy.replaceAll('_Id', '_' + suffix);
    expect(scan(left, right)).toStrictEqual({
      status: 'structure_match',
      importer: 'binance-us.tax.csv.v1',
      rows: 2,
      events: 2,
      warnings: 0,
      checkedCells: 7,
      retainedCells: 0,
      privacyReviewed: false,
    });
    expect(
      scan(
        left,
        right
          .replaceAll('masked-user', 'private-user')
          .replace('masked-method', 'private-method')
          .replace('masked-payment', 'private-payment')
          .replace('masked note', 'private note'),
        true,
      ),
    ).toStrictEqual({
      status: 'review_required',
      checkedCells: 7,
      retainedCells: 5,
      privacyReviewed: false,
      at: { originalLine: 2, originalColumn: 1, candidateLine: 2, candidateColumn: 1 },
    });
    expect(compare(left, right.replace('NULL', 'masked-order'))).toStrictEqual({
      status: 'different',
      reason: 'identifiers',
    });
  },
);

it('preserves Binance.US order groups on warning rows and treats repeated IDs as exact text', () => {
  const source = binance
    .replaceAll('NULL', '9007199254740992')
    .replace('Withdrawal,Withdrawal', 'Other,Other');
  const right = source.replaceAll('private', 'masked');
  expect(compare(source, right)).toMatchObject({
    status: 'structure_match',
    events: 1,
    warnings: 1,
  });
  expect(
    compareFixture(
      Buffer.from(source),
      Buffer.from(right.replace('9007199254740992', '9007199254740993')),
      { locate: true },
    ),
  ).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: { originalLine: 4, candidateLine: 4, column: 5 },
  });
  expect(
    compare(source, right.replaceAll('masked-user', 'demo').replace('demo,', 'second,')),
  ).toEqual({ status: 'invalid' });
});

const custom = kraken
  .split('\n')
  .map(
    (row, i) =>
      row +
      (i
        ? ',private owner ' + i + ',private desk ' + i + ',unused'
        : ',Attribution,取引部門,Other'),
  )
  .join('\n');
const moved = custom.replaceAll('private', 'demo').replace(/unused$/, ' ＰＲＩＶＡＴＥ  desk ２ ');

it('adds custom source positions and finds a normalized copy even in another ignored column', () => {
  expect(scan(custom, moved).status).toBe('structure_match');
  expect(
    compareFixture(Buffer.from(custom), Buffer.from(moved), {
      locate: true,
      checkRedaction: true,
      reviewColumns: [9, 8, 1],
    }),
  ).toStrictEqual({
    status: 'review_required',
    checkedCells: 12,
    retainedCells: 1,
    privacyReviewed: false,
    at: { originalLine: 3, originalColumn: 9, candidateLine: 4, candidateColumn: 10 },
  });
});

it('keeps built-in ID checks when a custom position is selected', () => {
  const right = custom.replaceAll('private', 'demo').replace('demo1,', 'private1,');
  expect(
    compareFixture(Buffer.from(custom), Buffer.from(right), {
      checkRedaction: true,
      reviewColumns: [8],
    }),
  ).toStrictEqual({
    status: 'review_required',
    checkedCells: 9,
    retainedCells: 1,
    privacyReviewed: false,
  });
});

it('rejects empty, repeated and out-of-range positions and requires explicit redaction review', () => {
  for (const reviewColumns of [[], [0], [2, 2], [-1], [1.2], [NaN], [Infinity], [8, 11]]) {
    expect(
      compareFixture(Buffer.from(custom), Buffer.from(moved), {
        checkRedaction: true,
        reviewColumns,
      }),
    ).toStrictEqual({ status: 'invalid' });
  }
  expect(
    compareFixture(Buffer.from(custom), Buffer.from(moved), {
      reviewColumns: [8],
    }),
  ).toStrictEqual({ status: 'invalid' });
});

it('accepts only one list of decimal positions with redaction enabled and keeps rejected input private', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-fixture-'));
  const original = join(dir, 'private.csv');
  const candidate = join(dir, 'copy.csv');
  const cli = fileURLToPath(new URL('../src/import-fixture-cli.ts', import.meta.url));
  function run(code: number, ...flags: string[]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', cli, ...flags, original, candidate],
      { encoding: 'utf8' },
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(code);
    return JSON.parse(result.stdout);
  }
  try {
    writeFileSync(original, custom);
    writeFileSync(candidate, moved);
    expect(run(3, '--review-columns=8,9', '--check-redaction')).toStrictEqual({
      status: 'review_required',
      checkedCells: 12,
      retainedCells: 1,
      privacyReviewed: false,
    });
    for (const flag of ['', '1,', ',2', '09', '1e0', '8, 9', 'private', '1,1', '11', '0']) {
      expect(run(2, '--check-redaction', '--review-columns=' + flag)).toStrictEqual({
        status: 'invalid',
      });
    }
    expect(run(3, '--check-redaction', '--list-retained=1', '--review-columns=8,9')).toStrictEqual({
      status: 'review_required',
      checkedCells: 12,
      retainedCells: 1,
      privacyReviewed: false,
      retainedLocations: [
        { originalLine: 3, originalColumn: 9, candidateLine: 4, candidateColumn: 10 },
      ],
      nextRetained: null,
    });
    for (const flag of ['', '0', '01', '1.0', '+1', '1e1', '2', 'private']) {
      expect(run(2, '--check-redaction', '--list-retained=' + flag)).toStrictEqual({
        status: 'invalid',
      });
    }
    expect(run(2, '--list-retained=1')).toStrictEqual({ status: 'invalid' });
    expect(run(2, '--check-redaction', '--list-retained=1', '--list-retained=2')).toStrictEqual({
      status: 'invalid',
    });
    expect(run(2, '--review-columns=8')).toStrictEqual({ status: 'invalid' });
    expect(run(2, '--check-redaction', '--review-columns=8', '--review-columns=9')).toStrictEqual({
      status: 'invalid',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

it('checks local files without emitting private values, errors or paths and never modifies an input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-path-'));
  const original = join(dir, 'private-original.csv');
  const candidate = join(dir, 'private-candidate.csv');
  const cli = fileURLToPath(new URL('../src/import-fixture-cli.ts', import.meta.url));
  const run = (expected: number, ...args: string[]) => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(result.stdout).not.toMatch(/private|76543|XXBT|demoA|2025-/);
    expect(result.status).toBe(expected);
    return JSON.parse(result.stdout);
  };
  try {
    writeFileSync(original, kraken);
    writeFileSync(candidate, example);
    expect(run(0, original, candidate)).toMatchObject({
      status: 'structure_match',
      privacyReviewed: false,
    });
    expect(readFileSync(candidate, 'utf8')).toBe(example);
    expect(run(0, '--check-redaction', original, candidate)).toMatchObject({
      checkedCells: 6,
      retainedCells: 0,
      privacyReviewed: false,
    });
    writeFileSync(candidate, example.replace('demo3', 'private3'));
    for (const flags of [
      ['--locate', '--check-redaction'],
      ['--check-redaction', '--locate'],
    ]) {
      expect(run(3, ...flags, original, candidate)).toEqual({
        status: 'review_required',
        checkedCells: 6,
        retainedCells: 1,
        privacyReviewed: false,
        at: { originalLine: 4, originalColumn: 1, candidateLine: 4, candidateColumn: 1 },
      });
    }
    expect(run(2, '--check-redaction', '--check-redaction', original, candidate)).toEqual({
      status: 'invalid',
    });
    expect(readFileSync(candidate, 'utf8')).toBe(example.replace('demo3', 'private3'));
    writeFileSync(candidate, example.replace('0.001', '0'));
    expect(run(1, original, candidate)).toEqual({ status: 'different', reason: 'events' });
    expect(run(1, '--locate', original, candidate)).toEqual({
      status: 'different',
      reason: 'events',
      at: { event: 3, originalLines: [4] },
    });
    expect(run(2, '--locate', original)).toEqual({ status: 'invalid' });
    expect(run(2, '--locate', original, dir)).toEqual({ status: 'invalid' });
    expect(run(2, original, dir).status).toBe('invalid');
    expect(run(2, original, join(dir, 'missing')).status).toBe('invalid');
    writeFileSync(candidate, 'private'.repeat(600000));
    expect(run(2, original, candidate).status).toBe('invalid');
    expect(readFileSync(original, 'utf8')).toBe(kraken);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

const [broker, fills, bitTrade, bitTradeSpot, sbi, gmo, wallet] = [
  {
    importer: 'bitbank.brokerage.csv.v1',
    header: '注文ID,通貨,売/買,数量,指値価格,売買日時',
    row: '90071992547409931,btc,買,0.00009542,10479030,2025/01/01 00:01:02',
    checkedCells: 1,
    warnings: 1,
  },
  {
    importer: 'bitbank.executions.csv.v1',
    header:
      '注文id,取引id,通貨ペア,現物/信用,タイプ,売/買,数量,価格,実現損益,発生手数料,実現手数料,実現利息,m/t,取引日時',
    row: '90071992547409931,90071992547409932,sol_jpy,現物,limit,buy,0.0152,21381.1,,-0.064998544,-0.064998544,,maker,2025-03-26 12:55:47',
    checkedCells: 2,
    warnings: 0,
  },
  {
    importer: 'bittrade.brokerage.csv.v1',
    header: '処理時間,通貨ペア,方向,約定量,約定価格,基軸通貨,約定総額,決済通貨,注文ID',
    row: '2025/1/1 0:01:02,btc/jpy,買い,0.002,8000000,btc,16000,jpy,90071992547409931',
    checkedCells: 1,
    warnings: 1,
  },
  {
    importer: 'bittrade.exchange.csv.v1',
    header:
      '処理時間,注文ステータス,通貨ペア,方向,約定量,約定価格,決済通貨,約定総額,基軸通貨,手数料,通貨単位,注文ID',
    row: '2025-12-31T19:20:30Z,指値,BTC_JPY,売り,0.001,"10,000,000",JPY,10000,BTC,1.2,JPY,90071992547409931',
    checkedCells: 1,
    warnings: 1,
  },
  {
    importer: 'sbi-vc.trade-record.csv.v1',
    header:
      '約定日時,取引番号,取引区分,銘柄,注文先（自己または委託の別）,売買,数量,約定レート,建玉損益,建玉損益（円）,取引手数料,レバレッジ手数料,決済損益（円）,円転レート',
    row: '2025/1/1 0:01:02,90071992547409931,現物,BTC/JPY,自己,買,0.002,8000000,,,0,,,',
    checkedCells: 1,
    warnings: 1,
  },
  {
    importer: 'gmo-coin.statement.csv.v1',
    header:
      '日時,精算区分,日本円受渡金額,注文ID,約定ID,建玉ID,銘柄名,注文タイプ,取引区分,売買区分,執行条件,約定数量,約定レート,約定金額,注文手数料,レバレッジ手数料,入出金区分,入出金金額,授受区分,数量,送付手数料,送付先/送付元,トランザクションID',
    row: '2025/02/01 12:29,取引所現物取引,12170,90071992547409931,90071992547409932,,BTC,,,売,成行,0.001,12171000,12171,1,,,,,,,,',
    checkedCells: 2,
    warnings: 0,
  },
  {
    importer: 'cryptocom.token-wallet.csv.v1',
    header:
      'Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind,Transaction Hash',
    row: '2025-02-14 01:02:03,"private, wallet",BTC,1,,,USD,2,2,crypto_deposit,private-hash',
    checkedCells: 2,
    warnings: 0,
  },
] as const;
const mask = (text: string) =>
  text.replaceAll('9007199254740993', '8007199254740993').replaceAll('private', 'demo');
it.each([
  broker,
  fills,
  bitTrade,
  bitTradeSpot,
  sbi,
  { ...sbi, header: sbi.header.replace('レバレッジ手数料', 'ファンディングレート（円）') },
  gmo,
  wallet,
])(
  'compares a masked $importer statement without leaking cell values',
  ({ importer, header, row, checkedCells, warnings }) => {
    const source = [header, row].join('\r\n');
    expect(scan(source, mask(source), true)).toStrictEqual({
      status: 'structure_match',
      importer,
      rows: 1,
      events: 1,
      warnings,
      checkedCells,
      retainedCells: 0,
      privacyReviewed: false,
    });
    expect(scan(source, source.replace('2025', '2024'), true)).toMatchObject({
      status: 'review_required',
      checkedCells,
      retainedCells: checkedCells,
      privacyReviewed: false,
    });
  },
);

it('checks full bitbank order IDs for partial fills independently of the execution column', () => {
  const second = fills.row.replace('9932,', '9933,');
  const source = [fills.header, fills.row, second].join('\n');
  const changed = mask(source).replace('9931,', '9934,');
  expect(scan(source, mask(source))).toMatchObject({
    status: 'structure_match',
    events: 2,
    checkedCells: 4,
  });
  for (const [a, b] of [
    [source, changed],
    [changed, source],
  ] as const)
    expect(locate(a, b)).toStrictEqual({
      status: 'different',
      reason: 'identifiers',
      at: { originalLine: 3, candidateLine: 3, column: 1 },
    });
  expect(locate(source, mask(source).replace('9933,', '9932,'))).toMatchObject({
    reason: 'identifiers',
    at: { column: 2 },
  });
});

it('preserves withheld orders and their potential links to earlier imports', () => {
  const source = [
    bitTrade.header,
    bitTrade.row,
    ...Array<string>(2).fill(bitTrade.row.replace('9931', '9932')),
  ].join('\n');
  const masked = mask(source);
  expect(scan(source, masked)).toMatchObject({
    status: 'structure_match',
    events: 1,
    warnings: 3,
    checkedCells: 3,
  });
  expect(locate(source, masked.replaceAll('80071992547409932', 'bad?'))).toMatchObject({
    status: 'different',
    reason: 'warnings',
    at: { originalLine: 3, candidateLine: 3 },
  });
});

it('requires the same GMO identity source when a numeric fill ID becomes a row fallback', () => {
  const source = [gmo.header, gmo.row].join('\n');
  expect(locate(source, mask(source).replace('80071992547409932', 'masked'))).toMatchObject({
    status: 'different',
    reason: 'events',
    at: { originalLines: [2] },
  });
});
it('scans a GMO transfer address and transaction ID even on unsupported rows', () => {
  const extra =
    '2025/05/08 08:05,取引所レバレッジ取引,2500,,7002,private-position,BTC_JPY,,決済,売,,,,,,,,,,,,private-address,private-hash';
  const source = [gmo.header, gmo.row, extra].join('\n');
  const redacted = mask(source).replace('7002', '8802');
  expect(scan(source, redacted)).toMatchObject({
    status: 'structure_match',
    events: 1,
    checkedCells: 6,
  });
  expect(scan(source, redacted.replace('demo-hash', 'private-address'), true)).toStrictEqual({
    status: 'review_required',
    checkedCells: 6,
    retainedCells: 1,
    privacyReviewed: false,
    at: { originalLine: 3, originalColumn: 22, candidateLine: 3, candidateColumn: 23 },
  });
});
it('keeps Crypto.com dust conversions together and checks descriptions even without a hash column', () => {
  const source = [
    wallet.header,
    wallet.row,
    '2025-02-15 01:02:03,private debit,UNI,-0.4,,,EUR,-8,-6,dust_conversion_debited,private-dust',
    '2025-02-15 01:02:03,private credit,CRO,9,,,EUR,12,13,dust_conversion_credited,private-dust',
  ].join('\n');
  expect(scan(source, mask(source))).toMatchObject({
    status: 'structure_match',
    events: 2,
    checkedCells: 6,
  });
  expect(locate(source, mask(source).replace('demo-dust', 'other'))).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: { originalLine: 4, candidateLine: 4, column: 11 },
  });
  const noHash = source.replace(/,[^,\n]+$/gm, '');
  expect(scan(noHash, mask(noHash).replace('demo debit', 'private debit'), true)).toMatchObject({
    status: 'review_required',
    checkedCells: 3,
    retainedCells: 1,
    at: { originalColumn: 2, candidateColumn: 2 },
  });
});

it('keeps Coinbase IDs distinct across valid and rejected records with a multiline preamble', () => {
  const source = coinbase
    .replace('private1,', '9007199254740992,')
    .replace('private2,', '9007199254740993,');
  const masked = source
    .replaceAll('private', 'test')
    .replaceAll('900719925474099', '800719925474099');
  const collision = masked.replace('8007199254740993,', '8007199254740992,');
  expect(scan(source, masked)).toMatchObject({
    status: 'structure_match',
    warnings: 1,
    retainedCells: 0,
  });
  for (const [left, right] of [
    [source, collision],
    [collision, source],
  ] as const) {
    expect(scan(left, right, true)).toStrictEqual({
      status: 'different',
      reason: 'identifiers',
      at: { originalLine: 5, candidateLine: 5, column: 1 },
    });
  }
});

it.each([
  ['txid', 1],
  ['refid', 2],
] as const)('detects changed Kraken %s groups on invalid rows', (_, column) => {
  const source = kraken + '\nprivate4,privateC,invalid,withdrawal,XXBT,-1,0';
  const masked = source.replaceAll('private', 'test');
  expect(scan(source, masked)).toMatchObject({ status: 'structure_match', warnings: 1 });
  const changed =
    column === 1 ? masked.replace('test4,', 'test3,') : masked.replace('testC,', 'testB,');
  expect(locate(source, changed)).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: { originalLine: 5, candidateLine: 5, column },
  });
});
it('compares effective Kraken references across columns while keeping independent IDs separate', () => {
  const source =
    kraken + '\nprivate4,privateC,invalid,deposit,XXBT,1,0\nprivateC,,invalid,deposit,XXBT,1,0';
  const masked = source.replaceAll('private', 'demo');
  const split = masked.replace('demoC,,', 'other,,');
  expect(scan(source, masked)).toMatchObject({ status: 'structure_match', warnings: 2 });
  for (const [left, right] of [
    [source, split],
    [split, source],
  ] as const) {
    expect(locate(left, right)).toStrictEqual({
      status: 'different',
      reason: 'identifiers',
      at: { originalLine: 6, candidateLine: 6, column: 1 },
    });
  }
  // A populated refid takes precedence. A txid that happens to match a refid is then unrelated.
  expect(
    compare(
      source.replace('privateC,,', 'privateC,privateD,'),
      split.replace('other,,', 'other,demoD,'),
    ),
  ).toMatchObject({ status: 'structure_match' });
});
it('uses Kraken historical line keys for blank IDs and reports physical record lines', () => {
  // A bare quoted CR moves physical lines without changing the historical counter.
  const source =
    '"private\rheader"\n' +
    kraken +
    '\n,,invalid,deposit,XXBT,1,0\nprivateX,privateY,invalid,deposit,XXBT,1,0';
  const collision = source.replaceAll('private', 'demo').replace('demoY,', 'line6,');
  expect(locate(source, collision)).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: { originalLine: 8, candidateLine: 8, column: 2 },
  });
});
it.each([
  ['注文 ID', bitflyer],
  ['取引ID', jp],
  ['登録番号', jp],
] as const)('preserves repeated %s fields in Japanese exports', (key, base) => {
  const [header, row] = base.split('\n');
  const source =
    key === '登録番号'
      ? [
          header,
          row!.replace('Address,,,', 'Address,private-x,,'),
          row!.replace('Address,,,', 'Address,private-x,,'),
        ].join('\n')
      : [header + ',' + key, row + ',private-x', row + ',private-x'].join('\n');
  const masked = source.replaceAll('private', 'demo');
  expect(scan(source, masked)).toMatchObject({ status: 'structure_match', retainedCells: 0 });
  expect(locate(source, masked.replace('demo-x', 'different'))).toStrictEqual({
    status: 'different',
    reason: 'identifiers',
    at: {
      originalLine: 3,
      candidateLine: 3,
      column: key === '登録番号' ? 15 : header!.split(',').length + 1,
    },
  });
});
