import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { OriginalRows } from './original-rows';

const header = [' Notes ', 'Transaction Type'];
const rows = [
  { line: 3, fields: ['Converted 1 ETH to 1 234 SOL', 'Convert'] },
  { line: 4, fields: ['Converted 1 ETH to 0 SOL', 'Convert'] },
  { line: 5, fields: [' Converted 1 ETH to 1,234 SOL ', ' convert '] },
  { line: 6, fields: ['Cancelled: Converted 1 ETH to 2 SOL', 'Receive'] },
];
const source = { filename: 'history.csv', importerId: 'coinbase.transactions.csv.v2' };

it.each([
  ['en', 'CSV line 3', 'CSV line 4'],
  ['ja', 'CSVの3行目', 'CSVの4行目'],
] as const)(
  'explains only unreadable Coinbase conversions beside the original %s rows',
  (lang, first, second) => {
    const html = renderToStaticMarkup(
      <OriginalRows lang={lang} row={{ ...source, sourceRows: { header, rows } }} />,
    );
    expect(html.match(/class="notice warn"/g)).toHaveLength(2);
    expect(html).toContain(first);
    expect(html).toContain(second);
    expect(html).toContain('Converted 1 ETH to 1 234 SOL');
  },
);

it('requires known Coinbase evidence and unambiguous type and notes headings', () => {
  for (const [importerId, columns] of [
    ['svdt.canonical.v1', header],
    [undefined, header],
    [source.importerId, ['Notes', 'Transaction Type', 'Notes']],
    [source.importerId, ['Notes', 'Transaction Type', 'Transaction   Type']],
    [source.importerId, ['Transaction Type']],
  ] as const) {
    const html = renderToStaticMarkup(
      <OriginalRows
        lang="en"
        row={{
          filename: 'history.csv',
          ...(importerId && { importerId }),
          sourceRows: { header: [...columns], rows },
        }}
      />,
    );
    expect(html).not.toContain('class="notice warn"');
  }
});

it.each([
  ['en', 'multiple remarks columns'],
  ['ja', '備考欄が複数'],
] as const)('explains ambiguous bitFlyer remarks in %s and displays both cells', (lang, text) => {
  const html = renderToStaticMarkup(
    <OriginalRows
      lang={lang}
      row={{
        filename: 'bitflyer.csv',
        importerId: 'bitflyer.trade-history.csv.v1',
        sourceRows: {
          header: ['備考', ' 備考 '],
          rows: [{ line: 7, fields: ['ordinary', 'AssetLock Start'] }],
        },
      }}
    />,
  );
  expect(html).toContain(text);
  expect(html).toContain('<td style="white-space:pre-wrap">ordinary</td>');
  expect(html).toContain('<td style="white-space:pre-wrap">AssetLock Start</td>');
});
