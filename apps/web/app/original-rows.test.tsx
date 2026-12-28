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

it.each([
  ['en', 'CSV line 7, column 4', 'Column 4'],
  ['ja', 'CSVの7行目の4列目', '列 4'],
] as const)(
  'locates extra fields and preserves their original text in %s',
  (lang, warning, column) => {
    const html = renderToStaticMarkup(
      <OriginalRows
        lang={lang}
        row={{
          filename: 'old.csv',
          sourceRows: {
            header: ['asset', 'quantity'],
            rows: [
              { line: 7, fields: ['BTC', '1', ' ', '234', ' <fee> '] },
              { line: 9, fields: ['BTC', '1,234', '', ' '] },
            ],
          },
        }}
      />,
    );
    expect(html.match(/class="notice warn"/g)).toHaveLength(1);
    expect(html).toContain(warning);
    expect(html).toContain(column);
    expect(html).toContain('<mark>234</mark>');
    expect(html).toContain('<mark> &lt;fee&gt; </mark>');
    expect(html.match(/<mark>/g)).toHaveLength(2);
    expect(html).toContain('1,234</td>');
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
    expect(html).not.toContain('does not identify both assets');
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

it.each([
  ['en', 'CSV line 7 has a negative increase', 'multiple increase columns'],
  ['ja', 'CSVの7行目の増加数量が負', '増加数量の列が複数'],
] as const)(
  'flags historical Japanese negative increases without rewriting source cells in %s',
  (lang, message, ambiguous) => {
    const show = (importerId: string, header: string[]) =>
      renderToStaticMarkup(
        <OriginalRows
          lang={lang}
          row={{
            filename: 'old.csv',
            importerId,
            sourceRows: {
              header,
              rows: [
                { line: 7, fields: ['2', '－０．５'] },
                { line: 9, fields: ['0', '-0'] },
              ],
            },
          }}
        />,
      );
    const columns = ['減少数量', ' 増加数量 '];
    const html = show('jp.industry-standard.csv.v1', columns);
    expect(html).toContain(message);
    expect(html).toContain('－０．５</td>');
    expect(html.match(/class="notice warn"/g)).toHaveLength(1);
    expect(show('jp.industry-standard.csv.v1', ['増加数量', '増加数量'])).toContain(ambiguous);
    expect(show('bitflyer.trade-history.csv.v1', columns)).not.toContain(message);
  },
);

const valuationHeader = [
  ' Price  Currency ',
  'Asset',
  'Transaction Type',
  'Price at Transaction',
  'Subtotal',
];
const valuationRows = [
  { line: 3, fields: [' ', 'ETH', ' Rewards Income ', '', '-0.00'] },
  { line: 4, fields: ['', 'ETH', 'Send', '1.25', ''] },
  { line: 5, fields: ['', 'ETH', 'Deposit', '', ''] },
  { line: 6, fields: ['USD', 'ETH', 'Receive', '1', ''] },
  { line: 7, fields: ['', 'USD', 'Withdrawal', '3', ''] },
  { line: 8, fields: ['', 'ETH', 'Convert', '', '8'] },
  { line: 9, fields: ['', 'ETH', 'Buy', '', '8'] },
];

it.each([
  ['en', 'CSV line 3', 'CSV line 4', 'price currency'],
  ['ja', 'CSVの3行目', 'CSVの4行目', '価格の通貨'],
] as const)(
  'identifies archived Coinbase values with a missing currency in %s',
  (lang, first, second, text) => {
    const html = renderToStaticMarkup(
      <OriginalRows
        lang={lang}
        row={{ ...source, sourceRows: { header: valuationHeader, rows: valuationRows } }}
      />,
    );
    expect(html.match(/class="notice warn"/g)).toHaveLength(2);
    for (const token of [first, second, text, '-0.00', '1.25']) expect(html).toContain(token);
  },
);

it('requires identifiable Coinbase valuation headings and source format', () => {
  for (const [importerId, header] of [
    [undefined, valuationHeader],
    ['svdt.canonical.v1', valuationHeader],
    [source.importerId, [...valuationHeader, 'Price Currency']],
    [source.importerId, [...valuationHeader, 'Transaction Type']],
    [source.importerId, valuationHeader.map((h) => (h.includes('Currency') ? 'Other' : h))],
  ] as const) {
    const html = renderToStaticMarkup(
      <OriginalRows
        lang="en"
        row={{
          ...(importerId && { importerId }),
          sourceRows: { header: [...header], rows: valuationRows },
        }}
      />,
    );
    expect(html).not.toContain('without a price currency');
  }
});

it.each([
  ['en', 'CSV line 7'],
  ['ja', 'CSVの7行目'],
] as const)('shows the archived quantity unit conflict in %s', (lang, lineLabel) => {
  const header = [
    'Timestamp',
    'Transaction Type',
    'Asset',
    'Quantity Transacted',
    'Price Currency',
    'Subtotal',
  ];
  const rows = [
    { line: 7, fields: ['2025-01-01T00:00:00Z', 'Rewards Income', 'ETH', '2 BTC', 'USD', '20'] },
  ];
  const render = (importerId: string, columns: string[]) =>
    renderToStaticMarkup(
      <OriginalRows lang={lang} row={{ importerId, sourceRows: { header: columns, rows } }} />,
    );
  const html = render(source.importerId, header);
  const notice = html.match(/<p class="notice warn">(.+?)<\/p>/)?.[1];
  for (const value of [lineLabel, 'Quantity Transacted', 'BTC', 'Asset', 'ETH'])
    expect(notice).toContain(value);
  expect(html).toContain('>2 BTC</td>');
  expect(render('svdt.canonical.v1', header)).not.toContain('notice warn');
  const ambiguous = render(source.importerId, [...header, ' Asset ']);
  expect(ambiguous).not.toContain(lineLabel);
  expect(ambiguous).toContain(
    lang === 'en' ? 'Repeated Coinbase CSV headings' : 'CoinbaseのCSVに重複する列名',
  );
  expect(ambiguous.match(/class="notice warn"/g)).toHaveLength(1);
  expect(
    render(source.importerId, [...header, 'ID', ' ID ']).match(/class="notice warn"/g),
  ).toHaveLength(2);
  expect(render('svdt.canonical.v1', [...header, ' Asset '])).not.toContain('notice warn');
});

it('checks the correct receipt for each original line without disclosing its fields or filename', () => {
  const render = (importId?: string) =>
    renderToStaticMarkup(
      <OriginalRows
        lang="ja"
        row={{
          ...(importId !== undefined && { importId }),
          filename: 'private.csv',
          sourceRows: {
            header: ['coin'],
            rows: [
              { line: 3, fields: ['BTC'] },
              { line: 8, fields: ['JPY'] },
            ],
          },
        }}
      />,
    );
  const html = render('imp-2');
  expect(html).toContain('href="/import/warnings/imp-2?line=3"');
  expect(html).toContain('href="/import/warnings/imp-2?line=8"');
  expect(html).toContain('8行目の保存済みの注意事項をすべて確認（新しいタブ）');
  expect(html.match(/href="[^"]+"/g)).toHaveLength(2);
  for (const id of [undefined, '', '..', 'other/receipt'])
    expect(render(id)).not.toContain('href=');
});
