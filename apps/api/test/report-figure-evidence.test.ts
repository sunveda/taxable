import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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

  it('checks the saved calculation digest before reporting a matching figure', () => {
    expect(() => checkFigureEvidence(evidence, { ...report, taxYear: 0 })).toThrow(/output hash/);
  });
});
