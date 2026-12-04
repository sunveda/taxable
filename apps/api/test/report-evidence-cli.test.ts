import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../src/report-provenance';
import { expect, it } from 'vitest';

// This integration test starts a new Node process for each CLI invocation.
it('prints one result only when the report ID, figure and original CSV all match', () => {
  const reportPath = fileURLToPath(new URL('./fixtures/us-2025-calculation.json', import.meta.url));
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const reportId = report.provenance.reportId;
  const eventId = 'canonical:coinbase:t1';
  const figure = { path: '/lots/0/quantity', value: '0.02', unit: 'BTC' };
  const header =
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id';
  const row = '2025-01-02T10:00:00Z,trade,USD,1000,BTC,0.02,USD,5,t1';
  const otherRow = row.replace('t1', 't2');
  const csv = [header, row, otherRow].join('\n');
  const sha256 = hash('sha256', csv);
  const evidence = {
    reportId,
    eventId,
    figure,
    filename: 'source.csv',
    sha256,
    importId: '4be877df-a807-4dd7-ab72-610fdfe34bb3',
    sourceRows: { header: header.split(','), rows: [{ line: 2, fields: row.split(',') }] },
  };
  const dir = mkdtempSync(join(tmpdir(), 'report evidence '));
  try {
    const csvPath = join(dir, 'source.csv');
    const evidencePath = join(dir, 'evidence.json');
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    const run = (expectedId: string, ...expectedCsv: string[]) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          cli,
          'check-evidence',
          evidencePath,
          reportPath,
          csvPath,
          expectedId,
          ...expectedCsv,
        ],
        { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) },
      );
    function expectFailure(id: string, reason: RegExp, ...expectedCsv: string[]) {
      const result = run(id, ...expectedCsv);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(reason);
      expect(result.stdout).toBe('');
    }
    writeFileSync(csvPath, csv);
    writeFileSync(evidencePath, JSON.stringify(evidence));
    const valid = run(reportId);
    expect(valid.status, valid.stderr).toBe(0);
    expect(JSON.parse(valid.stdout)).toEqual({
      reportId,
      eventId,
      ...figure,
      sha256,
      rowCount: 1,
      recordStartLines: [2],
    });
    expect(run(reportId, sha256).stdout).toBe(valid.stdout);
    const evidenceHash = digest(evidence);
    const pinned = run(reportId, sha256, evidenceHash, 'svdt.canonical.v1');
    expect(pinned.status).toBe(0);
    expect(JSON.parse(pinned.stdout)).toEqual({
      ...JSON.parse(valid.stdout),
      importerId: 'svdt.canonical.v1',
    });
    expectFailure(reportId, /header/, sha256, evidenceHash, 'kraken.ledgers.csv.v1');
    writeFileSync(
      evidencePath,
      JSON.stringify(Object.fromEntries(Object.entries(evidence).reverse()), null, 2),
    );
    expect(run(reportId, sha256, evidenceHash).stdout).toBe(valid.stdout);
    writeFileSync(
      evidencePath,
      JSON.stringify({
        ...evidence,
        sourceRows: { header: header.split(','), rows: [{ line: 3, fields: otherRow.split(',') }] },
      }),
    );
    expect(run(reportId, sha256).status).toBe(0);
    expectFailure(reportId, /evidence document/, sha256, evidenceHash);
    writeFileSync(evidencePath, JSON.stringify(evidence));
    expectFailure('0'.repeat(64), /expected ID/);
    writeFileSync(evidencePath, JSON.stringify({ ...evidence, figure: { ...figure, value: '1' } }));
    expectFailure(reportId, /exact value/);
    writeFileSync(evidencePath, JSON.stringify(evidence));
    writeFileSync(csvPath, csv + '\n');
    expectFailure(reportId, /SHA-256/);
    const replacementHash = hash('sha256', csv + '\n');
    writeFileSync(evidencePath, JSON.stringify({ ...evidence, sha256: replacementHash }));
    expectFailure(reportId, /expected CSV SHA-256/, sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
