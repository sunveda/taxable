import { readFileSync } from 'node:fs';
import { parseCsvRecords } from '@svdt/importers';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { sampleStatementId, type Statement } from './broker-statements';
import { demoBackend } from './demo-backend';
import { describeValuation } from './describe-valuation';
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
    expect(Object.keys(files)).toHaveLength(12);
  });
  it('links exact valuation evidence to the reported field and lot-level row', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const sale = calc.disposals[0]!;
    const quote = {
      asset: 'fiat:JPY',
      currency: 'USD',
      timestamp: '2025-06-01T19:00:00+09:00',
      unitPrice: '0.006912345678900',
      source: '=rate,"東京"',
    };
    sale.proceedsSource = {
      kind: 'trade_implied',
      from: { kind: 'converted_event_value', asset: 'ETH', quote },
    };
    sale.sellingCostsSource = {
      kind: 'unit_price_override',
      asset: 'BTC',
      unitPrice: '0.0000043210',
      overrideId: 'edit-42',
    };
    calc.disposals.push({
      ...sale,
      id: sale.id + 'b',
      proceeds: '0',
      proceedsSource: { kind: 'stated_proceeds', overrideId: 'sale-edit' },
    });
    const files = await unpack(JSON.stringify(calc));
    const schedule = rows(files['valuations.csv']!);
    expect(schedule).toHaveLength(4);
    expect(schedule[0]).toMatchObject({
      recordId: sale.id,
      eventId: sale.eventId,
      field: 'proceeds',
      asset: sale.asset,
      amount: sale.proceeds,
      currency: 'USD',
      sourceKind: 'trade_implied',
      impliedFromKind: 'converted_event_value',
      valuedAsset: 'ETH',
      quoteAsset: 'fiat:JPY',
      provider: "'" + quote.source,
      quotedAt: quote.timestamp,
      unitPrice: quote.unitPrice,
      unitPriceCurrency: 'USD',
      overrideId: '',
    });
    expect(schedule[1]).toMatchObject({
      field: 'sellingCosts',
      sourceKind: 'unit_price_override',
      overrideId: 'edit-42',
      unitPrice: '0.0000043210',
      unitPriceCurrency: 'USD',
      provider: '',
      quotedAt: '',
    });
    expect(schedule[2]).toMatchObject({
      recordId: sale.id + 'b',
      eventId: sale.eventId,
      sourceKind: 'stated_proceeds',
      overrideId: 'sale-edit',
      amount: '0',
      unitPrice: '',
    });
    expect(files['calculation.json']).toBe(JSON.stringify(calc));
  });

  it('keeps an amount available when a saved trade-implied source omits its other leg', async () => {
    const report = JSON.parse(fixture);
    report.disposals[0].proceedsSource = { kind: 'trade_implied' };
    const json = JSON.stringify(report);
    const source = report.disposals[0].proceedsSource;
    expect(describeValuation(source, 'en', 'USD')).toContain('unrecorded');
    expect(describeValuation(source, 'ja', 'USD')).toContain('未記録');
    const files = await unpack(json);
    expect(files['calculation.json']).toBe(json);
    expect(rows(files['valuations.csv']!)[0]).toMatchObject({
      amount: report.disposals[0].proceeds,
      sourceKind: 'trade_implied',
      impliedFromKind: '',
      unitPrice: '',
      quotedAt: '',
    });
  });

  it('distinguishes absent legacy evidence from an explicit zero valuation', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const sale = calc.disposals[0]!;
    delete sale.proceedsSource;
    const income = {
      id: 'reward',
      eventId: 'deposit',
      accountId: 'broker',
      asset: 'BTC',
      incomeType: 'staking',
      quantity: '1',
      receivedAt: sale.disposedAt,
      value: '0',
      taxable: true,
      ruleRefs: [],
    };
    calc.income = [
      { ...income, valueSource: { kind: 'missing_price' } },
      { ...income, id: 'receipt', taxable: false, valueSource: { kind: 'non_taxable' } },
    ];
    const schedule = rows((await unpack(JSON.stringify(calc)))['valuations.csv']!);
    expect(schedule.map((r) => [r.recordId, r.field, r.sourceKind, r.amount])).toEqual([
      [sale.id, 'proceeds', 'unrecorded', sale.proceeds],
      [sale.id, 'sellingCosts', 'unrecorded', '0'],
      ['reward', 'incomeValue', 'missing_price', '0'],
      ['receipt', 'incomeValue', 'non_taxable', '0'],
    ]);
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
    expect(rows(files['valuations.csv']!)).toContainEqual(
      expect.objectContaining({
        eventId: 'demo:coincheck:2',
        field: 'incomeValue',
        currency: 'JPY',
        amount: '25000',
        sourceKind: 'event_value',
      }),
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
