import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../src/report-provenance';
import { hash } from 'node:crypto';
import { correctionSchedule } from '@svdt/importers/accountant-csv';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { describe, expect, it } from 'vitest';
import { checkCorrectionSource, checkReportCorrections } from '../src/report-corrections';

function verify<T extends Parameters<typeof correctionSchedule>[0]>(payload: T) {
  const inputs = {
    ledger: [],
    overrides: [],
    prices: [],
    openingPositions: [],
    settings: {},
    brokerEvidence: [],
  };
  const { provenance } = fingerprintReport(payload, inputs, (text) => hash('sha256', text));
  const csv = correctionSchedule(payload);
  return {
    csv,
    report: { ...payload, provenance },
    check: (text = csv, id = provenance.reportId, sourceIndex?: string | null) =>
      checkReportCorrections(
        { ...payload, provenance },
        Buffer.from(text),
        id,
        sourceIndex == null ? sourceIndex : Buffer.from(sourceIndex),
      ),
  };
}
const outcome = { overrideId: 'ov-1', eventId: 'trade', status: 'revoked' };
const action = { asset: 'BTC', type: 'set_unit_price', unitPrice: '1.50' };
const entry = {
  id: 'ov-1',
  action,
  author: 'user',
  note: '=memo,"quoted"\ncontinued',
  createdAt: '2025-01-02T00:00:00Z',
};

describe('transaction correction schedule verification', () => {
  it('checks action details, revocation targets, escaped notes and scoped outcomes in their saved order', () => {
    const { csv, check } = verify({
      overrides: [
        outcome,
        { ...outcome, overrideId: 'ov-2', status: 'applied' },
        { ...outcome, overrideId: 'other' },
      ],
      correctionHistory: [
        entry,
        { ...entry, id: 'ov-2', action: { overrideId: 'ov-1', type: 'revoke' } },
      ],
    });
    expect(check().outcomesCompared).toBe(3);
    expect(csv).toContain('outside_report_scope');
    for (const edit of [
      csv.replaceAll('continued', 'edited'),
      csv.replaceAll('1.50', '15'),
      csv.replace('ov-2,trade', 'ov-1,trade'),
      csv.slice(0, csv.lastIndexOf('other,trade')),
      csv + csv.slice(csv.lastIndexOf('other,trade')),
    ]) {
      expect(() => check(edit)).toThrow('CSV differs');
    }
    expect(() => check(csv, 'wrong')).toThrow('expected ID');
  });

  it('distinguishes missing historical detail, an explicitly scoped history and an empty report', () => {
    const historical = verify({ overrides: [outcome] });
    const scoped = verify({ overrides: [outcome], correctionHistory: [] });
    expect(historical.csv).toContain('unrecorded');
    expect(historical.check().outcomesCompared).toBe(1);
    expect(() => scoped.check(historical.csv)).toThrow('CSV differs');
    expect(verify({ overrides: [] }).check().outcomesCompared).toBe(0);
  });
});

it('verifies the selected correction, archived source and physical CSV rows together', () => {
  const payload = {
    correctionHistory: [
      { id: 'direct', eventId: 'receive' },
      { id: 'pair-fix', eventId: 'pair' },
    ],
    correctionSourceEventIds: ['send', 'receive'],
    transferMatches: [{ transferId: 'pair', withdrawalId: 'send', depositId: 'receive' }],
    overrides: [{ overrideId: 'outside-year', eventId: 'receive' }],
  };
  const inputs = {
    ledger: [],
    overrides: [],
    prices: [],
    openingPositions: [],
    settings: {},
    brokerEvidence: [],
  };
  const { provenance } = fingerprintReport(payload, inputs, (text) => hash('sha256', text));
  const report = { ...payload, provenance };
  const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
  const row = '2025-02-01T10:05:00Z,deposit,,,USD,50,rx';
  const csv = Buffer.from(header + '\n' + row);
  const evidence = {
    reportId: provenance.reportId,
    eventId: 'receive',
    filename: 'deposit.csv',
    importId: '4be877df-a807-4dd7-ab72-610fdfe34bb3',
    importerId: 'svdt.canonical.v1',
    sha256: hash('sha256', csv),
    sourceRows: { header: header.split(','), rows: [{ line: 2, fields: row.split(',') }] },
  };
  const check = (
    correction: string,
    document: unknown = evidence,
    checksum = digest(document),
    original = csv,
  ) => checkCorrectionSource(document, report, original, provenance.reportId, correction, checksum);
  expect(check('direct')).toMatchObject({
    eventId: 'receive',
    correctionId: 'direct',
    correctionEventId: 'receive',
    sourceRole: 'direct',
    recordStartLines: [2],
    importerId: evidence.importerId,
  });
  expect(check('pair-fix')).toMatchObject({
    correctionId: 'pair-fix',
    eventId: 'receive',
    correctionEventId: 'pair',
    sourceRole: 'deposit',
  });
  const sentRow = '2025-02-01T10:00:00Z,withdrawal,USD,50,,,tx';
  const sentCsv = Buffer.from(header + '\n' + sentRow);
  const withdrawal = {
    ...evidence,
    eventId: 'send',
    filename: 'withdrawal.csv',
    sha256: hash('sha256', sentCsv),
    sourceRows: { header: header.split(','), rows: [{ line: 2, fields: sentRow.split(',') }] },
  };
  expect(check('pair-fix', withdrawal, digest(withdrawal), sentCsv)).toMatchObject({
    eventId: 'send',
    correctionEventId: 'pair',
    sourceRole: 'withdrawal',
  });
  expect(() => check('direct', withdrawal)).toThrow('does not link');
  for (const correction of ['', 'outside-year', 'unknown'])
    expect(() => check(correction)).toThrow('does not link');
  expect(() => check('direct', { ...evidence, reportId: 'another' })).toThrow('selected report');
  expect(() => check('direct', { ...evidence, figure: {} })).toThrow('transaction evidence');
  expect(() =>
    check('direct', { ...evidence, filename: 'replacement.csv' }, digest(evidence)),
  ).toThrow('evidence document');
  expect(() => check('direct', evidence, digest(evidence), Buffer.from(row))).toThrow(
    'CSV SHA-256',
  );
  expect(() =>
    checkCorrectionSource(
      evidence,
      { ...report, correctionHistory: [] },
      csv,
      provenance.reportId,
      'direct',
      digest(evidence),
    ),
  ).toThrow('output hash');
});

it('checks correction-source CSV bytes against links in the verified calculation', () => {
  const archive = {
    overrides: [outcome],
    correctionHistory: [{ ...entry, eventId: 'trade' }],
    transferMatches: [{ transferId: 'trade', depositId: 'receive', withdrawalId: 'send' }],
    correctionSourceEventIds: ['send', 'receive'],
  };
  const { check } = verify(archive);
  const header = '\uFEFFoverrideId,eventId,sourceEventId,sourceRole\r\n';
  const send = 'ov-1,trade,send,withdrawal\r\n',
    receive = 'ov-1,trade,receive,deposit\r\n';
  const csv = header + send + receive;
  expect(check(undefined, undefined, csv)).toMatchObject({
    outcomesCompared: 1,
    sourceLinksCompared: 2,
  });
  expect(check()).not.toHaveProperty('sourceLinksCompared');
  expect(() => check(undefined, undefined, null)).toThrow('missing correction-sources.csv');
  expect(verify({ overrides: [] }).check(undefined, undefined, null)).toMatchObject({
    outcomesCompared: 0,
    sourceLinksCompared: 0,
  });
  for (const changed of [
    header + send,
    header + receive + send,
    csv + send,
    csv.replace('withdrawal', 'direct'),
  ])
    expect(() => check(undefined, undefined, changed)).toThrow('correction source CSV differs');
  expect(() => check(undefined, 'another report', csv)).toThrow('expected ID');
  expect(() => verify({ overrides: [] }).check(undefined, undefined, header)).toThrow(
    'lacks archived',
  );
});

it('requires the source index for package checks while still accepting the legacy schedule command', () => {
  const { report, csv } = verify({
    overrides: [outcome],
    correctionHistory: [{ ...entry, eventId: 'trade' }],
    correctionSourceEventIds: ['trade'],
    transferMatches: [],
  });
  const dir = mkdtempSync(join(tmpdir(), 'correction package '));
  const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', cli, 'check-report-corrections', ...args], {
      encoding: 'utf8',
      env: { ...process.env, INIT_CWD: dir },
    });
  try {
    const id = report.provenance.reportId;
    writeFileSync(join(dir, 'calculation.json'), JSON.stringify(report));
    writeFileSync(join(dir, 'overrides.csv'), csv);
    const missing = run('.', id);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('missing correction-sources.csv');
    writeFileSync(
      join(dir, 'correction-sources.csv'),
      '\uFEFFoverrideId,eventId,sourceEventId,sourceRole\r\nov-1,trade,trade,direct\r\n',
    );
    const checked = run('.', id);
    expect(checked.status, checked.stderr).toBe(0);
    expect(JSON.parse(checked.stdout)).toMatchObject({
      sourceLinksCompared: 1,
      outcomesCompared: 1,
    });
    const legacy = run('calculation.json', 'overrides.csv', id);
    expect(legacy.status, legacy.stderr).toBe(0);
    expect(JSON.parse(legacy.stdout)).not.toHaveProperty('sourceLinksCompared');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
