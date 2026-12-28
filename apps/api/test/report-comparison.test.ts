import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from 'node:crypto';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { expect, it } from 'vitest';
import {
  checkReportComparison,
  compareReports,
  compareSavedReports,
} from '../src/report-comparison';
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

it('checks all downloaded pages, correction details, input changes and lot selection counts', () => {
  const before = report([], { values: [], specificIdentifications: [] });
  const after = report(
    Array.from({ length: 12 }, (_, i) => ({ ...applied, overrideId: String(i) })),
    {
      values: Array.from({ length: 51 }, (_, i) => (i === 50 ? null : i)),
      specificIdentifications: [{ lotId: 'lot' }],
    },
  );
  const expected = { before: before.provenance.reportId, after: after.provenance.reportId };
  const all = compareSavedReports(before, after, expected, null);
  const check = (value: unknown) => checkReportComparison(before, after, value, expected);
  expect(check(JSON.parse(JSON.stringify(all)))).toEqual({
    ...expected,
    totalChanges: 64,
    correctionOutcomeCount: 12,
    changedInputCount: 0,
  });
  for (const value of [
    compareSavedReports(before, after, expected, 0),
    compareReports(before, after),
    { ...all, changes: all.changes.slice(0, -1) },
    { ...all, changes: [...all.changes].reverse() },
    {
      ...all,
      correctionOutcomes: {
        ...all.correctionOutcomes,
        rows: all.correctionOutcomes?.rows.slice(0, 10),
      },
    },
    { ...all, periods: null },
    { ...all, nextOffset: 50 },
    { ...all, changedInputs: ['ledger'] },
    { ...all, lotSelections: { ...all.lotSelections, unchanged: true } },
    { ...all, unexpected: true },
  ])
    expect(() => check(value)).toThrow(/complete changes/);
  expect(() => checkReportComparison(after, before, all, expected)).toThrow(/expected ID/);
  expect(() => checkReportComparison(before, { ...after, values: [] }, all, expected)).toThrow(
    /output hash/,
  );
  const same = { before: expected.before, after: expected.before };
  expect(
    checkReportComparison(before, before, compareSavedReports(before, before, same, null), same),
  ).toMatchObject({ totalChanges: 0 });
});

it('checks the downloaded JSON from local files and never prints private values or paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'svdt-check-'));
  try {
    const before = report([], { note: 'sensitive-record' });
    const after = report([], { note: null });
    const expected = { before: before.provenance.reportId, after: after.provenance.reportId };
    const download = compareSavedReports(before, after, expected, null);
    const files = ['before', 'after', 'private-changes'].map((name) => join(root, name + '.json'));
    await Promise.all(
      [before, after, download].map((data, index) =>
        writeFile(files[index]!, JSON.stringify(data, null, 2)),
      ),
    );
    const run = () =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'src/report-cli.ts',
          'check-report-comparison',
          ...files,
          expected.before,
          expected.after,
        ],
        { encoding: 'utf8' },
      );
    const valid = run();
    expect(valid.status).toBe(0);
    expect(JSON.parse(valid.stdout)).toEqual({
      ...expected,
      totalChanges: 1,
      changedInputCount: 0,
      correctionOutcomeCount: 0,
    });
    for (const bad of [
      JSON.stringify({ ...download, extra: 'sensitive-record' }),
      Buffer.from([255]),
    ]) {
      await writeFile(files[2]!, bad);
      const failed = run();
      expect(failed.status).toBe(1);
      expect(failed.stdout).toBe('');
      expect(failed.stderr).not.toMatch(/sensitive-record|private-changes/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('matches the entire fix queue across pages independently of rank and preserves downloads', () => {
  const item = {
    id: 'one',
    kind: 'basis',
    asset: 'BTC',
    eventIds: ['a', 'b'],
    taxYear: 2025,
    impactKnown: false,
    message: 'private',
  };
  const other = { ...item, id: 'two', asset: null, eventIds: [], impactKnown: true };
  const reused = { ...item, id: 'three' };
  const old = report([], { issues: [item, other, reused], data: Array(60).fill(0) });
  const current = report([], {
    issues: [
      { ...other, impactKnown: false },
      { ...item, impactKnown: true },
      { ...reused, eventIds: ['b', 'a'], impactKnown: true },
    ],
    data: Array(60).fill(1),
  });
  const expected = { before: old.provenance.reportId, after: current.provenance.reportId };
  for (const offset of [0, 50, 100])
    expect(
      ReportComparison.parse(compareSavedReports(old, current, expected, offset)).issueCounts,
    ).toEqual({
      beforeOnly: 1,
      both: 2,
      afterOnly: 1,
      unknownBefore: 2,
      unknownAfter: 1,
      becameKnown: 1,
      becameUnknown: 1,
    });
  const file = compareSavedReports(old, current, expected, null);
  const changes = ReportComparison.parse(
    compareSavedReports(old, current, expected, 50),
  ).issueChanges;
  expect(changes).toEqual([
    {
      kind: 'basis',
      asset: null,
      eventIds: [],
      before: { rank: 2, impactKnown: true },
      after: { rank: 1, impactKnown: false },
    },
    {
      kind: 'basis',
      asset: 'BTC',
      eventIds: ['a', 'b'],
      before: { rank: 1, impactKnown: false },
      after: { rank: 2, impactKnown: true },
    },
    {
      kind: 'basis',
      asset: 'BTC',
      eventIds: ['b', 'a'],
      before: null,
      after: { rank: 3, impactKnown: true },
    },
    {
      kind: 'basis',
      asset: 'BTC',
      eventIds: ['a', 'b'],
      before: { rank: 3, impactKnown: false },
      after: null,
    },
  ]);
  expect(file).not.toHaveProperty('issueChanges');
  expect(file).not.toHaveProperty('issueCounts');
  expect(checkReportComparison(old, current, file, expected).totalChanges).toBeGreaterThan(60);
  expect(compareReports(old, current)).not.toHaveProperty('issueCounts');
});

it('bounds both directions independently without losing rank or counting a reorder as an impact change', () => {
  const items = (name: string) =>
    Array.from({ length: 12 }, (_, i) => ({
      id: name + i,
      kind: 'price',
      asset: null,
      eventIds: [],
      taxYear: 2025,
      impactKnown: true,
    }));
  const common = items('shared');
  const a = report([], { issues: [...common, ...items('old')] });
  const b = report([], { issues: [...items('new'), ...common.reverse()] });
  const page = compareSavedReports(
    a,
    b,
    { before: a.provenance.reportId, after: b.provenance.reportId },
    0,
  );
  expect(page.issueChanges).toHaveLength(20);
  expect(page.issueChanges?.[9]?.after?.rank).toBe(10);
  expect(page.issueChanges?.[10]?.before?.rank).toBe(13);
  expect(page.issueCounts).toMatchObject({ both: 12, beforeOnly: 12, afterOnly: 12 });
});

it('distinguishes absent, ambiguous and recorded empty queues', () => {
  const item = {
    id: 'x',
    kind: 'price',
    asset: 'JPY',
    eventIds: [],
    taxYear: 2025,
    impactKnown: false,
  };
  const a = report([], { issues: [] });
  function counts(b: ReturnType<typeof report>) {
    return compareSavedReports(
      a,
      b,
      { before: a.provenance.reportId, after: b.provenance.reportId },
      0,
    ).issueCounts;
  }
  expect(counts(a)).toMatchObject({ beforeOnly: 0, afterOnly: 0, both: 0 });
  expect(counts(report([], { issues: [item] }))).toMatchObject({
    afterOnly: 1,
    unknownAfter: 1,
    becameUnknown: 0,
  });
  expect(counts(report([]))).toBeUndefined();
  for (const issues of [
    [item, { ...item, kind: 'other' }],
    [{ ...item, id: ' ' }],
    [{ ...item, impactKnown: 'no' }],
    null,
  ])
    expect(counts(report([], { issues }))).toBeUndefined();
});
