import { readFileSync } from 'node:fs';
import { parseCsvRecords } from '@svdt/importers';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { demoBackend } from './demo-backend';
import { accountantPackage } from './accountant-package';
import type { Calculation } from './api-types';

const fixture = readFileSync(
  new URL('../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
  'utf8',
);
const unpack = async (json: string, demo = false) =>
  Object.fromEntries(
    Object.entries(unzipSync(await accountantPackage(json, demo))).map(([name, data]) => [
      name,
      strFromU8(data),
    ]),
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
