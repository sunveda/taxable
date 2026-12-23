import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lotSchedules, originalLotSchedule } from '@svdt/importers/accountant-csv';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { expect, it } from 'vitest';
import { checkReportLots } from '../src/report-lots';

const amounts = { accountId: '=a,"b"', asset: 'TRACE', quantity: '4', costBasis: '10.01' };
const first = {
  kind: 'sale',
  timestamp: '2024-01-01T00:00:00Z',
  eventId: '=sale,1',
  quantity: '1',
  costBasis: '2.5025',
  remainingQuantity: '3',
  remainingCostBasis: '7.5075',
};
const second = {
  kind: 'transfer',
  timestamp: '2025-02-01T00:00:00Z',
  eventId: 'moved',
  quantity: '0.25',
  costBasis: '0.625625',
  remainingQuantity: '2.75',
  remainingCostBasis: '6.881875',
};
const closing = { quantity: '2.75', costBasis: '6.881875', reductions: [first, second] };
const lot = {
  ...amounts,
  id: 'L1',
  eventId: 'purchase',
  parentLotId: null,
  origin: 'purchase',
  acquiredAt: '2023-01-01T00:00:00Z',
  ruleRefs: ['one', 'two'],
  yearEnd: closing,
};
const holding = {
  ...amounts,
  method: 'FIFO',
  quantity: closing.quantity,
  costBasis: closing.costBasis,
};
type Payload = Parameters<typeof lotSchedules>[0] & { engineVersion: string };

function files(payload: Payload) {
  const { holdings, lots, reductions, identifications } = lotSchedules(payload);
  return {
    holdings: Buffer.from(holdings),
    identifications: identifications ? Buffer.from(identifications) : null,
    lots: Buffer.from(lots),
    reductions: reductions === null ? null : Buffer.from(reductions),
  };
}

function sample(payload: Payload = { engineVersion: '0.10.0', holdings: [holding], lots: [lot] }) {
  const { provenance } = fingerprintReport(
    payload,
    {
      ledger: [],
      prices: [],
      openingPositions: [],
      overrides: [],
      settings: {},
      brokerEvidence: [],
    },
    (text) => hash('sha256', text),
  );
  const report = { ...payload, provenance };
  const schedules = files(payload);
  return {
    report,
    schedules,
    check: (updates: Partial<typeof schedules> = {}) =>
      checkReportLots(report, provenance.reportId, { ...schedules, ...updates }),
  };
}

it('checks the exact columns, spreadsheet escaping and running balances across tax years', () => {
  const { report, schedules, check } = sample();
  expect(schedules.holdings.toString()).toBe(
    '\uFEFFasset,accountId,method,quantity,costBasis\r\nTRACE,"\'=a,""b""",FIFO,2.75,6.881875\r\n',
  );
  expect(schedules.reductions!.toString()).toContain(
    '"\'=sale,1",2024-01-01T00:00:00Z,sale,1,2.5025,3,7.5075',
  );
  expect(check()).toEqual({
    reportId: report.provenance.reportId,
    holdingsCompared: 1,
    lotsCompared: 1,
    reductionsCompared: 2,
    balancesReconciled: 1,
  });
  expect(() => checkReportLots(report, '0'.repeat(64), schedules)).toThrow(/expected ID/);
  expect(() =>
    checkReportLots({ ...report, lots: [] }, report.provenance.reportId, schedules),
  ).toThrow(/output hash/);
  expect(() =>
    check({ holdings: Buffer.from(schedules.holdings.toString().replace('6.881875', '6.88')) }),
  ).toThrow(/holdings.csv/);
  expect(() => check({ lots: Buffer.from(schedules.lots.toString().replace('L1', 'L2')) })).toThrow(
    /lots.csv/,
  );
  expect(() => check({ lots: Buffer.from(originalLotSchedule(report.lots)) })).toThrow(/lots.csv/);
  expect(() => check({ reductions: null })).toThrow(/missing lot-reductions/);
  const [header, a, b] = schedules.reductions!.toString().split('\r\n');
  for (const rows of [[a], [b, a], [a, b, b]]) {
    expect(() => check({ reductions: Buffer.from([header, ...rows, ''].join('\r\n')) })).toThrow(
      /lot-reductions.csv/,
    );
  }
});

it('checks the identification schedule, including every reference, only when supplied', () => {
  const specificIdentifications = [
    {
      eventId: first.eventId,
      asset: lot.asset,
      accountId: lot.accountId,
      reference: '=order',
      lots: [{ lotId: lot.id, quantity: '1' }],
    },
  ];
  const { check, schedules } = sample({
    engineVersion: '0.11.0',
    holdings: [holding],
    lots: [lot],
    specificIdentifications,
  });
  expect(check().identifiedLotRowsCompared).toBe(1);
  expect(() => check({ identifications: null })).toThrow(/missing lot-identifications/);
  expect(() =>
    check({
      identifications: Buffer.from(schedules.identifications!.toString().replace('order', 'other')),
    }),
  ).toThrow(/lot-identifications/);
  expect(() => sample().check({ identifications: schedules.identifications })).toThrow(
    /Unexpected lot-identifications/,
  );
});

it('checks the underlying arithmetic even when all exported CSV bytes match the report', () => {
  for (const yearEnd of [
    { ...closing, quantity: '2.750000000000000001' },
    { ...closing, costBasis: '6.88187' },
    { ...closing, reductions: [{ ...first, remainingCostBasis: '7.5' }, second] },
    { ...closing, reductions: [{ ...first, remainingQuantity: '3.01' }, second] },
    { ...closing, reductions: [] },
  ]) {
    const { check } = sample({
      engineVersion: '0.10.0',
      holdings: [holding],
      lots: [{ ...lot, yearEnd }],
    });
    expect(() => check()).toThrow(/does not reconcile/);
  }
  for (const quantity of ['0', '4', '-1', 'NaN']) {
    const yearEnd = { ...closing, reductions: [{ ...first, quantity }, second] };
    expect(() =>
      sample({ engineVersion: '0.10.0', holdings: [holding], lots: [{ ...lot, yearEnd }] }).check(),
    ).toThrow(/Invalid/);
  }
});

it('requires a history for current open lots and checks proportional basis even when totals add up', () => {
  const base = { engineVersion: '0.10.0', holdings: [holding] };
  const unchanged = { quantity: '4', costBasis: '10.01' };
  expect(() => sample({ ...base, lots: [{ ...lot, yearEnd: unchanged }] }).check()).toThrow(
    /Missing reduction history/,
  );
  expect(
    sample({ ...base, lots: [{ ...lot, yearEnd: { ...unchanged, reductions: [] } }] }).check()
      .balancesReconciled,
  ).toBe(1);
  const yearEnd = {
    quantity: '3',
    costBasis: '8.01',
    reductions: [{ ...first, costBasis: '2', remainingCostBasis: '8.01' }],
  };
  expect(() => sample({ ...base, lots: [{ ...lot, yearEnd }] }).check()).toThrow(/cost allocated/);
});

it('verifies both old ZIP layouts without inventing reductions on old or pooled reports', () => {
  const old = JSON.parse(
    readFileSync(new URL('./fixtures/us-2025-calculation-v0.4.0.json', import.meta.url), 'utf8'),
  );
  const id = old.provenance.reportId;
  const csv = files(old);
  for (const lots of [csv.lots, Buffer.from(originalLotSchedule(old.lots))]) {
    expect(checkReportLots(old, id, { ...csv, lots })).toMatchObject({
      balancesReconciled: 0,
      lotsCompared: 2,
    });
  }
  const older = sample({
    engineVersion: '0.9.0',
    holdings: [holding],
    lots: [{ ...lot, yearEnd: { quantity: '2.75', costBasis: '6.881875' } }],
  });
  expect(older.check().balancesReconciled).toBe(0);
  const pooled = sample({
    engineVersion: '0.10.0',
    holdings: [{ ...holding, accountId: null, method: 'MOVING_AVERAGE' }],
    lots: [],
  });
  expect(pooled.check()).toMatchObject({
    holdingsCompared: 1,
    lotsCompared: 0,
    balancesReconciled: 0,
  });
  expect(() => pooled.check({ reductions: Buffer.alloc(0) })).toThrow(/Unexpected/);
  expect(() => pooled.check({ lots: Buffer.from(originalLotSchedule([])) })).toThrow(/lots.csv/);
});

it('reads a relative package directory, rejects missing files and links, and prints no financial details', () => {
  const { report, schedules } = sample();
  const dir = mkdtempSync(join(tmpdir(), 'lot review '));
  const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
  const run = () =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', cli, 'check-report-lots', '.', report.provenance.reportId],
      {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, INIT_CWD: dir },
        encoding: 'utf8',
      },
    );
  try {
    writeFileSync(join(dir, 'calculation.json'), JSON.stringify(report));
    writeFileSync(join(dir, 'lots.csv'), schedules.lots);
    writeFileSync(join(dir, 'holdings.csv'), schedules.holdings);
    const path = join(dir, 'lot-reductions.csv');
    const missing = run();
    expect(missing.status).toBe(1);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toMatch(/missing lot-reductions/);
    writeFileSync(path, schedules.reductions!);
    const ok = run();
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({
      reportId: report.provenance.reportId,
      balancesReconciled: 1,
    });
    expect(ok.stdout).not.toContain('TRACE');
    rmSync(path);
    symlinkSync('lots.csv', path);
    const linked = run();
    expect(linked.status).toBe(1);
    expect(linked.stdout).toBe('');
    expect(linked.stderr).toMatch(/regular file/);
    expect(linked.stderr).not.toContain(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
