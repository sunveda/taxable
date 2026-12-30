import { expect, it, vi } from 'vitest';
import { checkSbiFiles } from './sbi-files';
import { maxImportBytes } from './upload-limits';

const trades = (contents = 'private,headings\n100,"private\nnote"') =>
  new File([contents], 'TRADE_RECORD_LIST_private.csv');
const cash = (contents = 'amount,currency\n100,JPY') => new File([contents], 'cashflow_2026.CSV');

it('returns only shape and encoding for reversed file order, BOM and embedded line breaks', async () => {
  const result = await checkSbiFiles([cash('\uFEFFamount,currency\r\n1,BTC\r\n2,JPY'), trades()]);
  expect(result).toEqual({
    issue: null,
    trades: { rows: 1, columns: 2, encoding: 'utf-8' },
    cash: { rows: 2, columns: 2, encoding: 'utf-8' },
  });
  expect(JSON.stringify(result)).not.toContain('private');
});
it('keeps header-only files distinct from invalid files and decodes Shift_JIS', async () => {
  const bytes = new Uint8Array([0x82, 0xa0, 44, 65, 10, 49, 44, 50]);
  const result = await checkSbiFiles([new File([bytes], 'TRADE_RECORD_LIST.csv'), cash('One,Two')]);
  expect(result).toEqual({
    issue: null,
    trades: { rows: 1, columns: 2, encoding: 'shift_jis' },
    cash: { rows: 0, columns: 2, encoding: 'utf-8' },
  });
});
it('rejects extra files, same roles, zips and lookalikes without reading them', async () => {
  const file = trades();
  const read = vi.spyOn(file, 'arrayBuffer');
  for (const files of [
    [],
    [file],
    [file, trades()],
    [file, cash(), cash()],
    [file, new File(['x'], 'CASHFLOW.csv.exe')],
    [file, new File(['x'], 'OTHER_CASHFLOW.csv')],
  ]) {
    expect(await checkSbiFiles(files)).toEqual({ issue: 'pair' });
  }
  expect(await checkSbiFiles([file, new File(['x'], 'history.zip')])).toEqual({ issue: 'archive' });
  expect(read).not.toHaveBeenCalled();
});
it('rejects identical bytes, empty and oversized files and hides read errors', async () => {
  expect(await checkSbiFiles([trades('a,b'), cash('a,b')])).toEqual({ issue: 'duplicate' });
  const file = cash();
  const read = vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new Error('private contents'));
  for (const data of ['', 'x'.repeat(maxImportBytes + 1)])
    expect(await checkSbiFiles([trades(data), file])).toEqual({ issue: 'size' });
  expect(read).not.toHaveBeenCalled();
  expect(await checkSbiFiles([trades(), file])).toEqual({ issue: 'failed' });
});
it('reports the correct file and original physical line without leaking field text', async () => {
  for (const heading of [
    'One',
    'ONE,Ｏｎｅ',
    'Name,',
    'A,\u200bB',
    Array.from({ length: 65 }, (_, i) => String(i)).join(','),
  ]) {
    expect(await checkSbiFiles([trades(heading), cash()])).toEqual({
      issue: 'header',
      part: 'trades',
      line: 1,
    });
  }
  expect(await checkSbiFiles([trades(), cash('A,B\n1,"line\nend"\nprivate')])).toEqual({
    issue: 'width',
    part: 'cash',
    line: 4,
  });
  expect(await checkSbiFiles([cash(), trades('A,B\n1,"private')])).toEqual({
    issue: 'quotes',
    part: 'trades',
    line: 2,
  });
  expect(await checkSbiFiles([cash('\r\n'), trades()])).toEqual({ issue: 'empty', part: 'cash' });
  expect(await checkSbiFiles([cash('A,\x00B'), trades()])).toEqual({
    issue: 'encoding',
    part: 'cash',
  });
});

it('counts distinct shared values with first physical lines and multiplicity only', async () => {
  const a = trades('Id,Memo\n001,"a\nb"\nPrivate,x\n001,y\n001,z\n ,a\n,b\nprivate,k\n Private,q');
  const b = cash('Other,Ref\r\nx,Private\r\ny,001\r\nz,Private\r\nw,1\r\nq,');
  const result = await checkSbiFiles([b, a], { trades: 1, cash: 2 });
  if (result.issue !== null) throw Error('expected a valid pair');
  expect(result.overlap).toEqual({
    trades: { distinct: 4, blank: 2, repeated: 1 },
    cash: { distinct: 3, blank: 1, repeated: 1 },
    shared: 2,
    csv: expect.any(Blob),
    examples: [
      { trades: { line: 2, count: 3 }, cash: { line: 3, count: 1 } },
      { trades: { line: 4, count: 1 }, cash: { line: 2, count: 2 } },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/private|001|Memo|Other/i);
  expect(await result.overlap?.csv?.text()).toBe(
    'trade_column,trade_first_line,trade_rows,cash_column,cash_first_line,cash_rows\r\n' +
      '1,2,3,2,3,1\r\n1,4,1,2,2,2\r\n',
  );
});

it('exports only numeric positions for all shared values across batches and omits empty downloads', async () => {
  const ids = Array.from({ length: 6000 }, (_, i) => '=private' + i);
  const a = trades(['a,b', ...ids.map((id) => 'x,' + id)].join('\n'));
  const b = cash(['x,y', ...ids.map((id) => id + ',y').reverse()].join('\n'));
  const result = await checkSbiFiles([a, b], { trades: 2, cash: 1 });
  if (result.issue !== null || !result.overlap?.csv) throw Error('expected a report');
  expect(result.overlap.examples).toHaveLength(5);
  expect(result.overlap.shared).toBe(ids.length);
  const text = await result.overlap.csv.text();
  expect(text).not.toContain('private');
  expect(text.split('\r\n').slice(1)).toEqual([
    ...ids.map((_, i) => [2, i + 2, 1, 1, ids.length + 1 - i, 1].join(',')),
    '',
  ]);
  const none = await checkSbiFiles([a, b], { trades: 1, cash: 2 });
  if (none.issue !== null) throw Error('valid columns');
  expect(none.overlap?.shared).toBe(0);
  expect(none.overlap).not.toHaveProperty('csv');
});

it('bounds examples without capping totals or folding text', async () => {
  const keys = ['__proto__', 'constructor', 'a', 'b', '01', 'x', 'y', 'z'];
  const a = trades(
    ['Key,Memo', ...keys.map((key) => key + ',note'), ' A,x', 'Ａ,y', '1,z'].join('\n'),
  );
  const b = cash(['Ref,Unit', ...keys.map((key) => key + ',JPY'), 'A,n', '01,n'].join('\n'));
  const result = await checkSbiFiles([a, b], { trades: 1, cash: 1 });
  if (result.issue !== null) throw Error('expected a valid pair');
  expect(result.overlap?.shared).toBe(8);
  expect(result.overlap?.examples).toHaveLength(5);
  expect(result.overlap?.examples.at(-1)?.cash.count).toBe(2);
  expect(JSON.stringify(result)).not.toContain('__proto__');
});

it('validates each one-based column and still rejects malformed records during comparison', async () => {
  for (const invalid of [0, -1, 1.5, NaN, 3, Infinity]) {
    for (const columns of [
      { trades: 1, cash: invalid },
      { trades: invalid, cash: 2 },
    ])
      expect(await checkSbiFiles([trades(), cash()], columns)).toEqual({ issue: 'column' });
  }
  expect(await checkSbiFiles([trades(), cash('x,y\ninvalid')], { trades: 1, cash: 2 })).toEqual({
    issue: 'width',
    part: 'cash',
    line: 2,
  });
});
it('offers only a recognized nonempty SBI trade file by its original index, never the cash CSV', async () => {
  const header =
    '約定日時,取引番号,取引区分,銘柄,注文先（自己または委託の別）,売買,数量,約定レート,建玉損益,建玉損益（円）,取引手数料,レバレッジ手数料,決済損益（円）,円転レート';
  const row = '2025/1/1 0:01:02,90071992547409931,現物,BTC/JPY,自己,買,0.002,8000000,,,0,,,';
  for (const head of [header, header.replace('レバレッジ手数料', 'ファンディングレート（円）')]) {
    const file = trades(head + '\n' + row);
    const result = await checkSbiFiles([cash(), file]);
    expect(result).toMatchObject({
      issue: null,
      execution: { index: 1, importerId: 'sbi-vc.trade-record.csv.v1' },
    });
    expect(JSON.stringify(result)).not.toMatch(/90071992547409931|BTC|private/);
    expect(await checkSbiFiles([file, cash()], { trades: 2, cash: 1 })).toMatchObject({
      execution: { index: 0 },
    });
    expect(await checkSbiFiles([trades(head), cash()])).not.toHaveProperty('execution');
    expect(await checkSbiFiles([trades(), cash(head + '\n' + row)])).not.toHaveProperty(
      'execution',
    );
  }
});
