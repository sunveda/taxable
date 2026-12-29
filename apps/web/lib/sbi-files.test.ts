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
