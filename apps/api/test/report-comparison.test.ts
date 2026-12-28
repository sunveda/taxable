import { hash } from 'node:crypto';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { expect, it } from 'vitest';
import { compareReports, compareSavedReports } from '../src/report-comparison';
import { ReportComparison } from '../src/schemas';

const applied = { overrideId: 'a', eventId: 'trade', status: 'applied' };
const other = { ...applied, overrideId: 'b' };
function report(overrides: unknown, extra: Record<string, unknown> = {}) {
  const inputs = {
    ledger: [],
    overrides: [],
    prices: [],
    openingPositions: [],
    settings: {},
    brokerEvidence: [],
  };
  const payload = { overrides, ...extra };
  const { provenance } = fingerprintReport(payload, inputs, (s) => hash('sha256', s));
  return { ...payload, provenance };
}

it('keeps verified periods independent of change pages, direction and missing legacy fields', () => {
  const old = report([], {
    taxYear: 2024,
    rulePack: { id: 'jp', privateField: 'ignored' },
    timeZone: 'Asia/Tokyo',
    reportingCurrency: 'JPY',
  });
  const fresh = report([], {
    taxYear: 2025,
    rulePack: { id: 'us' },
    timeZone: 'America/Chicago',
    reportingCurrency: 'USD',
  });
  const expected = { before: old.provenance.reportId, after: fresh.provenance.reportId };
  const before = {
    jurisdiction: 'jp',
    taxYear: 2024,
    timeZone: 'Asia/Tokyo',
    reportingCurrency: 'JPY',
  };
  const after = {
    jurisdiction: 'us',
    taxYear: 2025,
    timeZone: 'America/Chicago',
    reportingCurrency: 'USD',
  };
  for (const offset of [0, 50, null]) {
    const result = ReportComparison.parse(compareSavedReports(old, fresh, expected, offset));
    expect(result.periods).toEqual({ before, after });
  }
  expect(compareReports(fresh, old).periods).toEqual({ before: after, after: before });
  const partial = report([], {
    taxYear: 2024,
    rulePack: { id: 'jp' },
    timeZone: 'Unknown/City',
    reportingCurrency: '?',
  });
  expect(compareReports(report([]), partial).periods).toEqual({
    before: null,
    after: { jurisdiction: 'jp', taxYear: 2024 },
  });
  expect(() => compareReports({ ...old, timeZone: 'UTC' }, fresh)).toThrow(/output hash/);
});

it('matches saved outcomes by both IDs without treating order or private notes as a change', () => {
  const record = { id: 'a', eventId: 'trade', note: 'private note', author: 'reviewer' };
  const left = report([applied, other], { correctionHistory: [record] });
  const right = report([other, applied], { correctionHistory: [{ ...record, note: 'edited' }] });
  const result = compareReports(left, right);
  expect(result.changes.length).toBeGreaterThan(0);
  expect(result.correctionOutcomes).toEqual({ added: 0, removed: 0, changed: 0, rows: [] });
});

it('compares status and reason, exposing detail links only for an exact saved record', () => {
  const blocked = { ...other, status: 'not_applicable', reason: 'currency_mismatch' };
  const left = report([applied, blocked], {
    correctionHistory: [
      { id: 'a', eventId: 'trade', note: 'sensitive' },
      { id: 'b', eventId: 'elsewhere' },
    ],
  });
  const right = report([
    { ...blocked, reason: 'asset_not_in_event' },
    { ...applied, status: 'revoked' },
  ]);
  expect(compareReports(left, right).correctionOutcomes).toEqual({
    added: 0,
    removed: 0,
    changed: 2,
    rows: [
      {
        overrideId: 'b',
        eventId: 'trade',
        before: { status: 'not_applicable', reason: 'currency_mismatch', details: false },
        after: { status: 'not_applicable', reason: 'asset_not_in_event', details: false },
      },
      {
        overrideId: 'a',
        eventId: 'trade',
        before: { status: 'applied', details: true },
        after: { status: 'revoked', details: false },
      },
    ],
  });
});

it('never pairs a correction with a different transaction and reverses additions and removals', () => {
  const left = report([applied]);
  const right = report([other, { ...applied, eventId: 'new' }]);
  const diff = compareReports(left, right).correctionOutcomes;
  expect(diff).toMatchObject({ added: 2, removed: 1, changed: 0 });
  expect(diff?.rows.map((row) => [row.eventId, row.before?.status, row.after?.status])).toEqual([
    ['trade', undefined, 'applied'],
    ['new', undefined, 'applied'],
    ['trade', 'applied', undefined],
  ]);
  expect(compareReports(right, left).correctionOutcomes).toMatchObject({
    added: 1,
    removed: 2,
    changed: 0,
  });
});

it('keeps counts across pages and returns every outcome in downloads and offline comparisons', () => {
  const left = report([]);
  const right = report(
    Array.from({ length: 55 }, (_, i) => ({ ...applied, overrideId: String(i) })),
  );
  const expected = { before: left.provenance.reportId, after: right.provenance.reportId };
  const page = compareSavedReports(left, right, expected, 0);
  expect(ReportComparison.parse(page)).toEqual(page);
  expect(page.nextOffset).toBe(50);
  expect(page.correctionOutcomes?.added).toBe(55);
  expect(page.correctionOutcomes?.rows).toHaveLength(10);
  expect(compareSavedReports(left, right, expected, 50).correctionOutcomes).toEqual(
    page.correctionOutcomes,
  );
  const full = compareSavedReports(left, right, expected, null);
  expect(full.correctionOutcomes?.rows).toHaveLength(55);
  expect(compareReports(left, right).correctionOutcomes).toEqual(full.correctionOutcomes);
  expect(() => compareSavedReports(left, { ...right, overrides: [] }, expected, 0)).toThrow(/hash/);
});

it('omits the optional comparison for missing, ambiguous or unsupported outcomes', () => {
  const left = report([applied]);
  for (const bad of [null, [applied, applied], [{ ...applied, status: 'unknown' }], [{}]]) {
    expect(compareReports(left, report(bad))).not.toHaveProperty('correctionOutcomes');
    expect(compareReports(report(bad), left)).not.toHaveProperty('correctionOutcomes');
  }
  expect(compareReports(report([]), report([]))).not.toHaveProperty('correctionOutcomes');
});

it('withholds links for duplicate history entries or IDs that cannot round-trip through the search form', () => {
  const record = { id: 'a', eventId: 'trade' };
  const right = report([applied, { ...other, overrideId: ' b ' }], {
    correctionHistory: [record, record, { ...record, id: ' b ' }],
  });
  expect(
    compareReports(report([]), right).correctionOutcomes?.rows.map((r) => r.after?.details),
  ).toEqual([false, false]);
});
