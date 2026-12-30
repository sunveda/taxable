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
