import { csvStartLine, worksheetRow, workbookLineFile } from './workbook-locations';
import { createHash } from 'node:crypto';
import { previewImport } from './preview-import';
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { importCsv } from '@svdt/importers';
import { geminiFormat, prepareGeminiWorkbook } from './gemini-workbook';
import { maxImportBytes } from './upload-limits';

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const names = [
  'Date',
  'Time (UTC)',
  'Type',
  'Symbol',
  'Specification',
  'USD Amount USD',
  'Fee (USD) USD',
  'BTC Amount BTC',
  'Fee (BTC) BTC',
  'Trade ID',
  'Order ID',
  'Tx Hash',
  'API Session',
  'Deposit Destination',
  'USD Balance USD',
];
const columns = names
  .map(
    (label, i) =>
      '<c r="' + String.fromCharCode(65 + i) + '1" t="inlineStr"><is><t>' + label + '</t></is></c>',
  )
  .join('');
const info = '<sheet name="Gemini" sheetId="1" r:id="rel1"/>';
const purchase =
  '<c r="A2"><v>45660</v></c><c r="B2"><v>0.5</v></c><c r="C2" t="s"><v>0</v></c><c r="D2" t="s"><v>1</v></c><c r="E2" t="str"><v>Exchange</v></c><c r="F2"><v>-123.40</v></c><c r="G2"><v>-0.05</v></c><c r="H2"><v>1.000000000000001E-7</v></c><c r="J2"><v>9876543210123456789</v></c><c r="K2"><v>3001</v></c><c r="M2" t="str"><v>privateSession</v></c><c r="N2" t="str"><v>privateAddress</v></c><c r="O2"><v>5555.56</v></c>';
function workbook({
  date = '0',
  sheets = info,
  target = 'worksheets/sheet1.xml',
  header = columns,
  cells = purchase,
  prefix = '',
  extra = '',
} = {}) {
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns="' +
        main +
        '" xmlns:r="' +
        rel +
        '"><workbookPr date1904="' +
        date +
        '"/><sheets>' +
        sheets +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel1" Type="' +
        rel +
        '/worksheet" Target="' +
        target +
        '"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      '<sst xmlns="' +
        main +
        '"><si><r><t>B</t></r><r><t>uy</t></r></si><si><t>BTCUSD</t></si></sst>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      prefix +
        '<worksheet xmlns="' +
        main +
        '"><sheetData><row r="1">' +
        header +
        '</row><row r="2">' +
        cells +
        '</row>' +
        extra +
        '</sheetData></worksheet>',
    ),
  });
}
it.each(['0', '1', 'true', 'false'])('preserves exact values in the 1904 date mode %s', (date) => {
  const offset = date === '1' || date === 'true';
  const result = prepareGeminiWorkbook(
    workbook({
      date,
      target: offset ? '/xl/worksheets/sheet1.xml' : 'worksheets/sheet1.xml',
      cells: purchase.replace('45660', offset ? '44198' : '45660'),
    }),
  );
  if (!result.ok) throw Error(result.error);
  expect(result.rows).toBe(1);
  expect(result.csv).not.toMatch(/private|Session|Destination|Balance|5555/);
  const parsed = importCsv(result.csv, { accountId: 'synthetic' });
  expect(parsed.warnings).toEqual([]);
  expect(parsed.events).toMatchObject([
    {
      id: 'gemini:synthetic:fill:9876543210123456789',
      timestamp: '2025-01-03T12:00:00.000Z',
      kind: 'trade',
      sent: { asset: 'fiat:USD', quantity: '123.4' },
      fee: { asset: 'fiat:USD', quantity: '0.05' },
      received: { asset: 'BTC', quantity: '0.0000001000000000000001' },
    },
  ]);
});
it('retains literal accounting values, embedded punctuation and sparse columns', () => {
  const cells = purchase
    .replace('r="F2"><v>-123.40', 'r="F2" t="str"><v>($1,234.50)')
    .replace('0.5</v>', '0.500000011574074</v>');
  const result = prepareGeminiWorkbook(workbook({ cells }));
  if (!result.ok) throw Error(result.error);
  expect(result.csv).toContain('"($1,234.50)"');
  const parsed = importCsv(result.csv, { accountId: 'a' });
  expect(parsed.events).toMatchObject([
    { sent: { quantity: '1234.5' }, timestamp: '2025-01-03T12:00:00.001Z' },
  ]);
});
it('keeps unsupported and repeated rows for normal line-by-line preview', () => {
  const repeat = purchase.replace(/([A-O])2"/g, '$13"');
  const extra = '<row r="3">' + repeat + '</row><row r="4"><c r="A4"><v>45660</v></c></row>';
  const result = prepareGeminiWorkbook(workbook({ extra }));
  if (!result.ok) throw Error(result.error);
  expect(result.rows).toBe(3);
  const parsed = importCsv(result.csv, { accountId: 'a' });
  expect(parsed.stats).toEqual({ rows: 3, skipped: 1, imported: 1 });
  expect(parsed.warnings.map((w) => w.line)).toEqual([3, 4]);
});
it.each([
  { date: 'unknown' },
  { target: '../worksheets/sheet1.xml' },
  { target: 'https://example.invalid/sheet.xml' },
  { prefix: '<!DOCTYPE worksheet>' },
  { sheets: info + info },
  { sheets: info.replace('name=', 'state="hidden" name=') },
  { header: columns.replace('Time (UTC)', 'Time') },
  { header: columns.replace('Type', 'Date') },
  { cells: purchase.replace('45660', '60') },
  { cells: purchase.replace('45660', '45660.5') },
  { cells: purchase.replace('0.5</v>', '1</v>') },
  { cells: purchase.replace('0.5</v>', '0.999999999999999</v>') },
  { cells: purchase.replace('9876543210123456789', '9.8E+18') },
  { cells: purchase.replace('r="F2"', 'r="F3"') },
  { cells: purchase.replace('r="F2"', 'r="E2"') },
  { cells: purchase.replace('r="F2"', 'r="ZZZ2"') },
  { cells: purchase.replace('t="s"><v>0', 't="s"><v>40') },
  { cells: purchase + '<c r="P2"><v>1</v></c>' },
  { cells: purchase.replace('123.40</v>', '123.40</v><v>5</v>') },
  { cells: purchase.replace('r="C2" t="s"', 'r="C2" t="e"') },
  { cells: '' },
])('rejects unexpected worksheet structure or unsafe conversions %#', (options) => {
  const result = prepareGeminiWorkbook(workbook(options));
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain('private');
});
it('rejects formulas even with cached values and never returns partial CSV data', () => {
  expect(
    prepareGeminiWorkbook(
      workbook({ cells: purchase.replace('<v>-123.40', '<f>1+1</f><v>-123.40') }),
    ),
  ).toEqual({ ok: false, error: 'workbookFormula' });
});
it('bounds individual shared values before resolving repeated references', () => {
  const file = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns="' +
        main +
        '" xmlns:r="' +
        rel +
        '"><sheets>' +
        info +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rel1" Type="' +
        rel +
        '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      '<sst xmlns="' + main + '"><si><t>' + 'x'.repeat(32768) + '</t></si></sst>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet xmlns="' +
        main +
        '"><sheetData><row r="1">' +
        columns +
        '</row><row r="2">' +
        purchase +
        '</row></sheetData></worksheet>',
    ),
  });
  expect(prepareGeminiWorkbook(file)).toEqual({ ok: false, error: 'workbookSize' });
});

it('bounds compressed and expanded sizes before processing a worksheet', () => {
  expect(prepareGeminiWorkbook(new Uint8Array(maxImportBytes + 1))).toEqual({
    ok: false,
    error: 'workbookSize',
  });
  expect(
    prepareGeminiWorkbook(
      zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(24 * 1024 * 1024 + 1) }),
    ),
  ).toEqual({ ok: false, error: 'workbookSize' });
  expect(prepareGeminiWorkbook(strToU8('plain text'))).toEqual({
    ok: false,
    error: 'workbookInvalid',
  });
});

function earlierWorkbook(bytes: Uint8Array) {
  return new File([new Uint8Array(bytes)], 'private-earlier.XLSX');
}

function preparedCsv(cells = purchase) {
  const result = prepareGeminiWorkbook(workbook({ cells }));
  if (!result.ok) throw Error(result.error);
  return result.csv;
}

function currentGemini() {
  return {
    file: new File([preparedCsv()], 'current.csv'),
    account: 'synthetic',
    importerId: geminiFormat,
  };
}

it.each(['', geminiFormat])(
  'compares an earlier workbook and resolves only its prepared receipt for %s',
  async (importerId) => {
    const cells = purchase.replace('-0.05', '-0.12');
    const bytes = workbook({ cells });
    const result = await previewImport({
      ...currentGemini(),
      importerId,
      earlierFile: earlierWorkbook(bytes),
      history: [bytes, preparedCsv(cells)].map((data) => ({
        importerId: geminiFormat,
        accountName: 'synthetic',
        sha256: createHash('sha256').update(data).digest('hex'),
      })),
    });
    expect(result).toMatchObject({
      ok: true,
      events: 1,
      fileMatches: { same: [] },
      comparison: {
        preparedWorkbook: true,
        identical: false,
        counts: { changed: 1 },
        fileMatches: { same: [1] },
        examples: [{ current: 2, earlier: 2 }],
      },
    });
    if (!result.ok || !result.comparison || 'error' in result.comparison)
      throw Error('comparison failed');
    expect(JSON.stringify(result) + (await result.comparison.file.text())).not.toMatch(
      /private|9876543210|0\.12|5555/,
    );
  },
);

it('reports exact CSV equality after dropping unrelated workbook columns', async () => {
  const earlierFile = earlierWorkbook(workbook({ cells: purchase.replace('5555.56', '999.00') }));
  const result = await previewImport({ ...currentGemini(), earlierFile });
  expect(result).toMatchObject({
    ok: true,
    comparison: { preparedWorkbook: true, identical: true, counts: { unchanged: 1 } },
  });
});

it.each([
  ['workbookLayout', () => workbook({ sheets: info + info })],
  ['workbookInvalid', () => new Uint8Array()],
  ['workbookFormula', () => workbook({ cells: purchase.replace('<v>45660', '<f>A1</f><v>45660') })],
  ['workbookSize', () => new Uint8Array(maxImportBytes + 1)],
] as const)(
  'preserves current transactions when earlier conversion fails with %s',
  async (reason, fixture) => {
    const result = await previewImport({
      ...currentGemini(),
      earlierFile: earlierWorkbook(fixture()),
    });
    expect(result).toMatchObject({
      ok: true,
      events: 1,
      comparison: { error: 'earlierWorkbook', reason },
    });
  },
);

it('requires the current format to be Gemini before reading an earlier workbook', async () => {
  const file = new File(
    ['timestamp,type,received_asset,received_quantity,id\n2025-01-01T00:00:00Z,deposit,ETH,1,a'],
    'current.csv',
  );
  const result = await previewImport({
    file,
    account: 'synthetic',
    importerId: '',
    earlierFile: earlierWorkbook(new Uint8Array([1])),
  });
  expect(result).toMatchObject({
    ok: true,
    events: 1,
    comparison: { error: 'earlierWorkbook', reason: 'workbookMismatch' },
  });
});

it.each(['Commission notes', 'Fee Destination', 'Total Amount', 'Fee (USD) BTC', 'BTC Amount ETH'])(
  'stops before returning a CSV with populated unrecognized column %s',
  async (name) => {
    const data = workbook({ header: columns.replace('API Session', name) });
    expect(prepareGeminiWorkbook(data)).toEqual({ ok: false, error: 'workbookColumns' });
    const result = await previewImport({ ...currentGemini(), earlierFile: earlierWorkbook(data) });
    expect(result).toMatchObject({
      ok: true,
      events: 1,
      comparison: { error: 'earlierWorkbook', reason: 'workbookColumns' },
    });
    expect(JSON.stringify(result)).not.toContain('privateSession');
  },
);

it('omits the informational rate and empty unknown headings but keeps both output indices', () => {
  const header =
    columns
      .replace('API Session', 'Trading Fee Rate (bps)')
      .replace('Deposit Destination', 'Deposit Tx Output')
      .replace('USD Balance USD', 'Withdrawal Tx Output') +
    '<c r="P1" t="str"><v>Custom Commission</v></c>';
  const cells = purchase.replace('privateAddress', '000045').replace('5555.56', '7');
  const result = prepareGeminiWorkbook(workbook({ header, cells }));
  if (!result.ok) throw Error(result.error);
  expect(result.csv).not.toMatch(/privateSession|Trading Fee Rate|Commission/);
  expect(result.csv).toContain('Deposit Tx Output,Withdrawal Tx Output');
  expect(result.csv).toContain(',000045,7\r\n');
});

it('rejects an unfamiliar fee even when its first value appears late or is zero', () => {
  const extra = '<row r="7"><c r="P7"><v>0</v></c></row>';
  const header = columns + '<c r="P1" t="str"><v>Extra fee</v></c>';
  expect(prepareGeminiWorkbook(workbook({ header, extra }))).toEqual({
    ok: false,
    error: 'workbookColumns',
  });
});

it.each(['&#13;&#10;', '&#13;', '&#10;'])(
  'maps multiline values and skipped rows back to the original worksheet (%s)',
  async (newline) => {
    const cells = purchase.replace('Exchange', 'Exchange' + newline + 'Note');
    const extra = '<row r="3"></row><row r="184"><c r="A184"><v>45660</v></c></row>';
    const result = prepareGeminiWorkbook(workbook({ cells, extra }));
    if (!result.ok) throw Error(result.error);
    expect(result.locations).toEqual({ csvLines: [1, 2, 4], sheetRows: [1, 2, 184] });
    expect(worksheetRow(result.locations, ' 004 ')).toBe(184);
    expect(csvStartLine(result.locations, ' 00184 ')).toBe(4);
    for (const [i, sheet] of result.locations.sheetRows.entries()) {
      const line = csvStartLine(result.locations, String(sheet));
      expect(line).toBe(result.locations.csvLines[i]);
      expect(worksheetRow(result.locations, String(line))).toBe(sheet);
    }
    for (const value of ['', '0', '3', '4', '183', '185', '+2', '2.0', '2e0', '00000000002'])
      expect(csvStartLine(result.locations, value)).toBeUndefined();
    for (const value of ['', '0', '3', '5', '4.0', '4e0', '-4', 'incomplete'])
      expect(worksheetRow(result.locations, value)).toBeUndefined();
    const parsed = importCsv(result.csv, { accountId: 'synthetic' });
    expect(parsed.warnings.some((w) => w.line === 4)).toBe(true);
    expect(await workbookLineFile(result.locations).text()).toBe(
      'csv_line,worksheet_row\r\n1,1\r\n2,2\r\n4,184\r\n',
    );
  },
);
it('retains separate locations for identical CSVs under different worksheet row numbers', async () => {
  const cells = purchase.replace(/([A-O])2"/g, '$1' + '92"');
  const earlier = workbook({ cells: '', extra: '<row r="92">' + cells + '</row>' });
  const result = await previewImport({ ...currentGemini(), earlierFile: earlierWorkbook(earlier) });
  expect(result).toMatchObject({
    ok: true,
    comparison: { identical: true, earlierLocations: { csvLines: [1, 2], sheetRows: [1, 92] } },
  });
});
it('does not offer worksheet numbers for an earlier manual CSV', async () => {
  const result = await previewImport({ ...currentGemini(), earlierFile: currentGemini().file });
  expect(result).toMatchObject({ ok: true, comparison: { identical: true } });
  if (!result.ok) throw Error('preview failed');
  expect(result.comparison).not.toHaveProperty('earlierLocations');
});
