import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkReportWorksheets } from '../src/report-worksheets';

const statementId = '4be877df-a807-4dd7-ab72-610fdfe34bb3';
const amounts = {
  description: '=TRACE,東京',
  dateAcquired: '2025-01-01',
  dateSold: '2025-04-30',
  proceeds: '100.00',
  costBasis: '105.50',
  adjustmentCode: null,
  adjustment: null,
  gain: '-5.50',
};
const proposal = {
  sourceLine: 2,
  status: 'verify_basis_correction',
  columns: { ...amounts, box: 'G', adjustmentCode: 'B', adjustment: '0.00' },
};
const entries = [proposal, { sourceLine: 3, status: 'draft', columns: { ...amounts, box: 'G' } }];
const reconciliation = { statementId, form8949Worksheet: { status: 'available', entries } };
const unreportedSalesWorksheet = {
  accountName: 'broker',
  entries: [
    { disposalId: 'one', status: 'draft', columns: { ...amounts, box: 'L' } },
    { disposalId: 'two', status: 'needs_review', reason: 'engine_issue' },
  ],
};
const statementRows = 'draft-8949-worksheet.csv',
  statementTotals = 'draft-8949-subtotals.csv',
  salesRows = 'unreported-sales-worksheet.csv',
  salesTotals = 'unreported-draft-totals.csv';
const columns =
  'status,reason,box,description,dateAcquired,dateSold,proceeds,costBasis,adjustmentCode,adjustment,gain\r\n';
const cells = '"\'=TRACE,東京",2025-01-01,2025-04-30,100.00,105.50,';
const files = {
  [statementRows]:
    '\uFEFFsourceLine,' +
    columns +
    '2,verify_basis_correction,,G,' +
    cells +
    'B,0.00,-5.50\r\n3,draft,,G,' +
    cells +
    ',,-5.50\r\n',
  [statementTotals]:
    '\uFEFFstatementId,status,box,rows,proceeds,costBasis,adjustment,gain\r\n' +
    statementId +
    ',draft,G,1,100.00,105.50,,-5.50\r\n' +
    statementId +
    ',verify_basis_correction,G,1,100.00,105.50,0.00,-5.50\r\n',
  [salesRows]:
    '\uFEFFaccountName,disposalId,' +
    columns +
    'broker,one,draft,,L,' +
    cells +
    ',,-5.50\r\nbroker,two,needs_review,engine_issue,,,,,,,,,\r\n',
  [salesTotals]:
    '\uFEFFaccountName,box,rows,proceeds,costBasis,gain\r\nbroker,L,1,100.00,105.50,-5.50\r\n',
};
let dir: string;
const write = (file: string, content: string) => writeFileSync(join(dir, file), content);
function report(data: object) {
  const payload = { taxYear: 2025, ...data };
  const { provenance } = fingerprintReport(
    payload,
    {
      ledger: [],
      overrides: [],
      prices: [],
      openingPositions: [],
      settings: {},
      brokerEvidence: [],
    },
    (text) => hash('sha256', text),
  );
  write('calculation.json', JSON.stringify({ ...payload, provenance }));
  return provenance.reportId;
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worksheet package '));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('requires every row and subtotal byte, including conditional adjustments, escaping and order', async () => {
  const id = report({ reconciliation, unreportedSalesWorksheet });
  for (const [file, data] of Object.entries(files)) write(file, data);
  const check = () => checkReportWorksheets(dir, id);
  await expect(check()).resolves.toEqual({ reportId: id, filesCompared: Object.keys(files) });
  for (const [file, data] of Object.entries(files)) {
    write(file, data.replace('-5.50', '-5.51'));
    await expect(check()).rejects.toThrow(file);
    rmSync(join(dir, file));
    await expect(check()).rejects.toThrow('Missing ' + file);
    write(file, data);
  }
  write(statementTotals, files[statementTotals].replace(',0.00,', ',,'));
  await expect(check()).rejects.toThrow(statementTotals);
  write(statementTotals, files[statementTotals]);
  write(salesRows, files[salesRows].slice(1));
  await expect(check()).rejects.toThrow(salesRows);
  await expect(checkReportWorksheets(dir, '0'.repeat(64))).rejects.toThrow('expected ID');
});

it('checks report identity and readable UTF-8 before comparing the CSVs', async () => {
  const id = report({ reconciliation });
  const filename = join(dir, 'calculation.json');
  const json = readFileSync(filename, 'utf8');
  write('calculation.json', json.replace('TRACE', 'changed'));
  await expect(checkReportWorksheets(dir, id)).rejects.toThrow('output hash');
  writeFileSync(filename, Buffer.from([255, 254]));
  await expect(checkReportWorksheets(dir, id)).rejects.toThrow('UTF-8');
  rmSync(filename);
  await expect(checkReportWorksheets(dir, id)).rejects.toThrow('Missing calculation.json');
});

it('does not accept unneeded schedules, malformed drafts or reports without worksheets', async () => {
  const empty = { ...unreportedSalesWorksheet, entries: [] };
  const id = report({ reconciliation: { statementId }, unreportedSalesWorksheet: empty });
  write(salesRows, '\uFEFFaccountName,disposalId,' + columns);
  await expect(checkReportWorksheets(dir, id)).resolves.toEqual({
    reportId: id,
    filesCompared: [salesRows],
  });
  for (const file of [statementRows, statementTotals, salesTotals]) {
    write(file, '');
    await expect(checkReportWorksheets(dir, id)).rejects.toThrow('Unexpected ' + file);
    rmSync(join(dir, file));
  }
  const bad = { ...proposal, columns: { ...proposal.columns, adjustment: null } };
  const malformed = report({
    reconciliation: { statementId, form8949Worksheet: { status: 'available', entries: [bad] } },
  });
  await expect(checkReportWorksheets(dir, malformed)).rejects.toThrow('malformed');
  await expect(checkReportWorksheets(dir, report({}))).rejects.toThrow('no available worksheet');
  await expect(
    checkReportWorksheets(dir, report({ unreportedSalesWorksheet: { ...empty, entries: [{}] } })),
  ).rejects.toThrow('Invalid worksheet');
});

it('checks one extracted package from a relative CLI path without printing its financial data', () => {
  const id = report({ reconciliation });
  const run = () =>
    spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('../src/report-cli.ts', import.meta.url)),
        'check-report-worksheets',
        '.',
        id,
      ],
      {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, INIT_CWD: dir },
        encoding: 'utf8',
      },
    );
  write(statementRows, files[statementRows]);
  write(statementTotals, files[statementTotals]);
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    reportId: id,
    filesCompared: [statementRows, statementTotals],
  });
  rmSync(join(dir, statementRows));
  symlinkSync('calculation.json', join(dir, statementRows));
  const failure = run();
  expect(failure.status).toBe(1);
  expect(failure.stdout).toBe('');
  expect(failure.stderr).toMatch(/regular file/);
  expect(failure.stderr).not.toContain('TRACE');
}, 30000);
