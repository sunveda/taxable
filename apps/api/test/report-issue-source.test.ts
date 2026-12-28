import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fingerprintReport,
  issueSourceRows,
  issueSourceSelection,
} from '@svdt/tax-engine/report-provenance';
import { expect, it } from 'vitest';
import { checkIssueSource } from '../src/report-issue-source';
import { digest } from '../src/report-provenance';

const transfer = { transferId: 'pair', withdrawalId: 'send', depositId: 'receive' };
const payload = {
  issues: [
    { id: 'private-issue', eventIds: ['pair'] },
    { id: 'other', eventIds: ['receive'] },
    { id: 'empty', eventIds: [] },
    { id: 'another', eventIds: ['pair'] },
  ],
  transferMatches: [transfer],
};
const { provenance } = fingerprintReport(
  payload,
  { ledger: [], overrides: [], prices: [], openingPositions: [], settings: {}, brokerEvidence: [] },
  (s) => hash('sha256', s),
);
const report = { ...payload, provenance };
const id = provenance.reportId;
const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
const row = '2025-02-01T10:05:00Z,deposit,,,USD,50,private-record';
const csv = Buffer.from(header + '\n' + row);
const evidence = {
  reportId: id,
  eventId: 'receive',
  filename: 'private-file.csv',
  importId: '4be877df-a807-4dd7-ab72-610fdfe34bb3',
  importerId: 'svdt.canonical.v1',
  sha256: hash('sha256', csv),
  sourceRows: { header: header.split(','), rows: [{ line: 2, fields: row.split(',') }] },
};
const pin = (rank: number, source: number, value: unknown = evidence) =>
  digest(issueSourceSelection(rank, source, value));
function verify(
  rank = 1,
  source = 2,
  document: unknown = evidence,
  selection = pin(rank, source, document),
  file = csv,
) {
  return checkIssueSource(document, report, file, id, rank, source, selection);
}

it('resolves both transfer legs in order, retains the first duplicate and refuses ambiguity', () => {
  expect(issueSourceRows(['send', 'pair', 'receive'], [transfer])).toEqual([
    { eventId: 'send', sourceEventId: 'send', sourceRole: 'direct' },
    { eventId: 'pair', sourceEventId: 'receive', sourceRole: 'deposit' },
  ]);
  expect(issueSourceRows(['pair'], [transfer, transfer])).toBeNull();
  expect(issueSourceRows(['pair'], [{ ...transfer, depositId: 'send' }])).toBeNull();
  expect(verify()).toMatchObject({
    rank: 1,
    source: 2,
    sourceRole: 'deposit',
    recordStartLines: [2],
  });
  expect(verify(1, 1, { ...evidence, eventId: 'send' }).sourceRole).toBe('withdrawal');
  expect(verify(2, 1).sourceRole).toBe('direct');
  expect(JSON.stringify(verify())).not.toMatch(/private-|receive/);
});

it('checks the original pin even for issues sharing a transaction and verifies CSV contents independently', () => {
  expect(() => verify(4, 2, evidence, pin(1, 2))).toThrow(/saved queue/);
  expect(() => verify(1, 2, { ...evidence, filename: 'renamed' }, pin(1, 2))).toThrow(
    /saved queue/,
  );
  for (const [rank, source] of [
    [1, 1],
    [3, 1],
    [2, 2],
    [1, 0],
    [1, 3],
  ] as const)
    expect(() => verify(rank, source)).toThrow(/source position/);
  expect(() => verify(0, 1)).toThrow(/rank/);
  expect(() => verify(1, 2, { ...evidence, figure: {} })).toThrow(/transaction evidence/);
  expect(() => verify(1, 2, { ...evidence, reportId: 'a'.repeat(64) })).toThrow(
    /transaction evidence/,
  );
  expect(() => verify(1, 2, evidence, pin(1, 2), Buffer.from('altered'))).toThrow(/CSV SHA-256/);
  expect(() =>
    verify(1, 2, {
      ...evidence,
      sourceRows: { ...evidence.sourceRows, rows: [{ line: 2, fields: ['altered'] }] },
    }),
  ).toThrow();
  expect(() =>
    checkIssueSource(evidence, { ...report, issues: [] }, csv, id, 1, 2, pin(1, 2)),
  ).toThrow(/output hash/);
  expect(() => checkIssueSource(evidence, report, csv, 'wrong', 1, 2, pin(1, 2))).toThrow(
    /expected ID/,
  );
});

it('checks the three files locally without printing filenames or row contents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'private-files-'));
  try {
    const paths = ['private-evidence.json', 'report.json', 'private-original.csv'].map((name) =>
      join(dir, name),
    );
    await Promise.all(
      [JSON.stringify(evidence, null, 2), JSON.stringify(report), csv].map((data, i) =>
        writeFile(paths[i]!, data),
      ),
    );
    const run = (rank: string) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'src/report-cli.ts',
          'check-issue-source',
          ...paths,
          id,
          rank,
          '2',
          pin(1, 2),
        ],
        { encoding: 'utf8' },
      );
    const success = run('1');
    expect(success.status).toBe(0);
    expect(JSON.parse(success.stdout)).toMatchObject({
      rank: 1,
      sourceRole: 'deposit',
      rowCount: 1,
    });
    expect(success.stdout).not.toContain('private-');
    const bad = run('01');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/one-based/);
    await writeFile(paths[0]!, 'private-malformed');
    const broken = run('1');
    expect(broken.status).toBe(1);
    expect(broken.stderr).not.toContain('private-');
    expect(broken.stdout).toBe('');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);
