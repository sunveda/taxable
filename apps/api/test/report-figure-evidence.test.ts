import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { digest, verifyReport } from '../src/report-provenance';
import { checkFigureEvidence } from '../src/report-figure-evidence';

const report = JSON.parse(
  readFileSync(new URL('./fixtures/us-2025-calculation.json', import.meta.url), 'utf8'),
);
const eventId = 'canonical:coinbase:t1';
const figure = {
  path: '/summary/form8949/0/gain',
  value: '397.5',
  unit: 'USD',
  rulePack: report.rulePack,
  sourceTransactions: [eventId, 'canonical:coinbase:t2'].map((id) => ({
    eventId: id,
    hasArchivedRows: true,
  })),
};
const recordedRules = [
  'us.trade_fee',
  'us.basis.methods',
  'us.basis.per_wallet',
  'us.holding_period',
];
const evidence = { reportId: report.provenance.reportId, eventId, figure };

describe('offline figure evidence', () => {
  it('checks a Form 8949 gain against both the sale and its acquisition', () => {
    for (const { eventId } of figure.sourceTransactions) {
      expect(checkFigureEvidence({ ...evidence, eventId }, report)).toEqual({
        reportId: evidence.reportId,
        eventId,
        path: figure.path,
        value: '397.5',
        unit: 'USD',
      });
    }
  });

  it('checks an asset quantity in an older figure export without rule or source lists', () => {
    const quantity = { path: '/lots/0/quantity', value: '0.02', unit: 'BTC' };
    expect(checkFigureEvidence({ ...evidence, figure: quantity }, report)).toMatchObject(quantity);
  });

  it.each([
    { ...evidence, figure: undefined },
    { ...evidence, reportId: '0'.repeat(64) },
    { ...evidence, eventId: 'another-transaction' },
    { ...evidence, figure: { ...figure, path: '/summary/form8949/9/gain' } },
    { ...evidence, figure: { ...figure, value: '397.50' } },
    { ...evidence, figure: { ...figure, unit: 'JPY' } },
    { ...evidence, figure: { ...figure, rulePack: { ...report.rulePack, version: 'wrong' } } },
    { ...evidence, figure: { ...figure, sourceTransactions: figure.sourceTransactions.slice(1) } },
    { ...evidence, figure: { ...figure, sourceTransactions: Array(2).fill({ eventId }) } },
  ])('rejects inconsistent figure evidence', (changed) => {
    expect(() => checkFigureEvidence(changed, report)).toThrow();
  });

  it('requires an individual evidence row even when a report total has the same amount', () => {
    const total = { ...figure, path: '/summary/form8949Totals/partI/gain' };
    expect(() => checkFigureEvidence({ ...evidence, figure: total }, report)).toThrow(
      'Expected a saved row with supporting transactions.',
    );
  });

  it('checks the saved calculation digest before reporting a matching figure', () => {
    expect(() => checkFigureEvidence(evidence, { ...report, taxYear: 0 })).toThrow(/output hash/);
  });
});

describe('offline rule references', () => {
  const checkRules = (ids: string[]) =>
    checkFigureEvidence(
      {
        ...evidence,
        figure: { ...figure, rules: ids.map((id) => ({ id, citation: null })) },
      },
      report,
    );

  it('recognizes the recorded references and matching Form 8949 rounding rule in any order', () => {
    expect(checkRules(['us.rounding', ...recordedRules].reverse())).toMatchObject({
      value: '397.5',
    });
  });

  it.each([
    ['missing rounding', recordedRules],
    ['missing recorded rule', [...recordedRules.slice(1), 'us.rounding']],
    ['unrelated rule', [...recordedRules, 'jp.rounding']],
    ['duplicate', [...recordedRules, 'us.rounding', 'us.rounding']],
    ['empty', []],
  ] as const)('rejects a %s rule list', (_, ids) => {
    expect(() => checkRules([...ids])).toThrow(/rule IDs/i);
  });

  it('checks recorded historical IDs and identifies an unavailable Form 8949 rounding rule', () => {
    const { payload, provenance } = verifyReport(report);
    const rulePack = { ...report.rulePack, version: 'historical-fixture' };
    const historicalPayload = { ...payload, rulePack };
    const base = {
      format: provenance.format,
      inputs: provenance.inputs,
      outputHash: digest(historicalPayload),
    };
    const reportId = digest(base);
    const historical = { ...historicalPayload, provenance: { ...base, reportId } };
    const check = (ids: string[]) =>
      checkFigureEvidence(
        {
          ...evidence,
          reportId,
          figure: { ...figure, rulePack, rules: ids.map((id) => ({ id })) },
        },
        historical,
      );
    expect(check(recordedRules)).toMatchObject({ reportId });
    expect(() => check([...recordedRules, 'past.rounding'])).toThrow(/historical-fixture/);
    expect(() => check(recordedRules.slice(1))).toThrow(/rule IDs/i);
  });
});

it('verifies the recorded transferred balance against both the acquisition and transfer', () => {
  const closing = { path: '/lots/1/yearEnd/costBasis', value: '502.5', unit: 'USD' };
  for (const id of [eventId, 'canonical:coinbase:t3']) {
    expect(
      checkFigureEvidence({ ...evidence, eventId: id, figure: closing }, report),
    ).toMatchObject(closing);
  }
  for (const changed of [
    { unit: 'BTC' },
    { value: '1005' },
    { path: '/lots/0/yearEnd/costBasis' },
  ]) {
    expect(() =>
      checkFigureEvidence({ ...evidence, figure: { ...closing, ...changed } }, report),
    ).toThrow();
  }
});
