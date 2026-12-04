import { readFileSync } from 'node:fs';
import { parseCsvRecords } from '@svdt/importers';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { sampleStatementId, type Statement } from './broker-statements';
import { demoBackend } from './demo-backend';
import { accountantPackage } from './accountant-package';
import type { Calculation } from './api-types';

const fixture = readFileSync(
  new URL('../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
  'utf8',
);
const unpack = async (json: string, demo = false, statement?: Statement) =>
  Object.fromEntries(
    Object.entries(unzipSync(await accountantPackage(json, demo, statement))).map(
      ([name, data]) => [name, strFromU8(data)],
    ),
  );
function rows(csv: string) {
  const [header, ...records] = parseCsvRecords(csv, { strictQuotes: true });
  return records.map(({ fields }) =>
    Object.fromEntries(header!.fields.map((key, i) => [key, fields[i]])),
  );
}
describe('accountant package', () => {
  it('preserves the exact US report, rounded totals, source links, and unknown issue impacts', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const files = await unpack(fixture);
    expect(files['calculation.json']).toBe(fixture);
    expect(files['README.txt']).toContain(calc.provenance!.reportId);
    const sale = calc.disposals[0]!;
    expect(rows(files['disposals.csv']!)[0]).toMatchObject({
      id: sale.id,
      eventId: sale.eventId,
      lotId: sale.lotId,
      proceeds: sale.proceeds,
      sellingCosts: sale.sellingCosts,
      gain: sale.gain,
    });
    expect(rows(files['summary.csv']!)).toContainEqual({
      field: 'form8949Totals.partI.gain',
      amount: '397.5',
    });
    expect(rows(files['issues.csv']!)[0]).toMatchObject({
      impactKnown: 'false',
      impactMin: '',
      impactMax: '',
    });
    expect(files['income.csv']).toContain('receivedAt');
    expect(rows(files['income.csv']!)).toEqual([]);
    expect(Object.keys(files)).toHaveLength(11);
  });
  it('packages only the selected statement, including review reasons and missing ledger sales', async () => {
    const calc = await demoBackend.calculate('broker-review', {
      jurisdiction: 'us',
      taxYear: 2025,
      brokerStatementId: sampleStatementId,
    });
    const comparison = calc.reconciliation!;
    expect(comparison.statementId).toBe(sampleStatementId);
    const statement = await demoBackend.getStatement('broker-review', sampleStatementId);
    const archive = await unpack(JSON.stringify(calc), true, statement);
    expect(JSON.parse(archive['broker-statement.json']!)).toEqual(statement);
    expect(rows(archive['broker-source-lines.csv']!)[0]).toMatchObject({
      sourceLine: '2',
      proceeds: '5500',
      costBasis: '4700',
    });
    expect(() =>
      accountantPackage(JSON.stringify(calc), true, { ...statement, id: 'unrelated' }),
    ).toThrow(/does not match/);
    expect(rows(archive['broker-comparison.csv']!)).toHaveLength(comparison.lines.length);
    expect(
      rows(archive['broker-comparison.csv']!).some((row) =>
        JSON.parse(row.statuses!).includes('not_in_engine'),
      ),
    ).toBe(true);
    const entries = rows(archive['draft-8949-worksheet.csv']!);
    expect(entries).toContainEqual(
      expect.objectContaining({
        sourceLine: '3',
        status: 'needs_review',
        reason: 'unresolved_match',
        proceeds: '',
        gain: '',
      }),
    );
    expect(rows(archive['unpaired-disposals.csv']!)).toHaveLength(
      comparison.unpairedDisposals.length,
    );
    delete comparison.form8949Worksheet;
    const older = await unpack(JSON.stringify(calc));
    expect(older['draft-8949-worksheet.csv']).toBeUndefined();
    expect(older['broker-comparison.csv']).toBe(archive['broker-comparison.csv']);
  });
  it('includes draft amounts only for confirmed account-wide sales', async () => {
    const calc: Calculation = JSON.parse(fixture);
    calc.unreportedSalesWorksheet = {
      accountName: 'broker',
      statementIds: [],
      entries: [
        { disposalId: 'a', status: 'awaiting_confirmation', reviewKey: 'key' },
        { disposalId: 'b', status: 'needs_review', reason: 'statement_match' },
        { disposalId: 'c', status: 'reported' },
        {
          disposalId: 'd',
          status: 'draft',
          columns: {
            box: 'I',
            description: '1 BTC',
            dateAcquired: '2025-01-01',
            dateSold: '2025-05-01',
            proceeds: '112.01',
            costBasis: '150.00',
            gain: '-37.99',
            adjustmentCode: null,
            adjustment: null,
          },
        },
      ],
    };
    const files = await unpack(JSON.stringify(calc));
    const worksheet = rows(files['unreported-sales-worksheet.csv']!);
    expect(worksheet.map((r) => [r.disposalId, r.status, r.reason, r.box, r.gain])).toEqual([
      ['a', 'awaiting_confirmation', '', '', ''],
      ['b', 'needs_review', 'statement_match', '', ''],
      ['c', 'reported', '', '', ''],
      ['d', 'draft', '', 'I', '-37.99'],
    ]);
    expect(JSON.parse(files['calculation.json']!).unreportedSalesWorksheet).toEqual(
      calc.unreportedSalesWorksheet,
    );
  });
  it('exports current and superseded upload evidence only when it was recorded', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const worksheet = { accountName: 'broker', statementIds: ['current'], entries: [] };
    calc.unreportedSalesWorksheet = worksheet;
    const filename = 'broker-statement-evidence.csv';
    const legacy = await unpack(JSON.stringify(calc));
    expect(legacy[filename]).toBeUndefined();
    const evidence = [
      { id: 'old', sha256: 'a'.repeat(64), replacedBy: 'current' },
      { id: 'current', sha256: 'b'.repeat(64), replacedBy: null },
    ];
    calc.unreportedSalesWorksheet = { ...worksheet, statementEvidence: evidence };
    const current = await unpack(JSON.stringify(calc));
    expect(rows(current[filename]!)).toEqual([evidence[0], { ...evidence[1], replacedBy: '' }]);
    expect(current['README.txt']).toContain(filename);
    calc.unreportedSalesWorksheet = { ...worksheet, statementIds: [], statementEvidence: [] };
    expect(rows((await unpack(JSON.stringify(calc)))[filename]!)).toEqual([]);
  });
  it('exports Japanese reported totals, staking income and pooled holdings from the engine', async () => {
    const calc = await demoBackend.calculate('accountant-package-test', {
      jurisdiction: 'jp',
      taxYear: 2025,
    });
    if (calc.summary.model !== 'jp_miscellaneous_income') throw new Error('Wrong sample report');
    const files = await unpack(JSON.stringify(calc), true);
    expect(rows(files['summary.csv']!)).toContainEqual({
      field: 'reported.taxableMiscellaneousIncome',
      amount: calc.summary.reported.taxableMiscellaneousIncome,
    });
    expect(rows(files['income.csv']!)).toContainEqual(
      expect.objectContaining({
        eventId: 'demo:coincheck:2',
        incomeType: 'staking',
        value: '25000',
      }),
    );
    expect(rows(files['holdings.csv']!)).toContainEqual(
      expect.objectContaining({ accountId: '', method: 'TOTAL_AVERAGE' }),
    );
    expect(files['README.txt']).toContain('JPY');
  });
  it('preserves literal names, exact gains, and legacy and demo labels', async () => {
    const calc: Calculation = JSON.parse(fixture);
    delete calc.provenance;
    const sale = calc.disposals[0]!;
    sale.accountId = '=literal,"大阪"\n2';
    sale.gain = '-123456789012345678.000000009';
    const files = await unpack(JSON.stringify(calc), true);
    expect(rows(files['disposals.csv']!)[0]).toMatchObject({
      accountId: "'" + sale.accountId,
      gain: sale.gain,
    });
    expect(files['README.txt']).toContain('Demo / サンプルデータ');
    expect(files['README.txt']).toContain('Report ID: unavailable');
  });
});
