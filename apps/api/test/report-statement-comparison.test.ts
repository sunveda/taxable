import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareBrokerStatements, parseBrokerStatement } from '@svdt/importers';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { checkStatementComparison } from '../src/report-statement-comparison';

const left =
  'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,sale_transaction_id\r\nsale,BTC,1,2025-02-03,100,50,covered,private-sale';
const right = left.replace(',50,', ',51,');
const source = (id: string, csv: string) => ({
  id,
  sha256: hash('sha256', csv),
  lines: parseBrokerStatement(csv, 2025),
});
const { document } = compareBrokerStatements(
  'private-account',
  2025,
  source('00000000-0000-4000-8000-000000000001', left),
  source('00000000-0000-4000-8000-000000000002', right),
);
const json = canonicalJson(document);
const digest = hash('sha256', json);
let directory: string;
const write = (name: string, content: string) => writeFileSync(join(directory, name), content);
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'svdt-comparison-'));
  write('baseline.csv', left);
  write('comparison.csv', right);
  write('comparison.json', json);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it('checks both originals offline from the CLI and prints counts without private data', () => {
  const run = () =>
    spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/report-cli.ts', 'check-statement-comparison', directory, digest],
      { encoding: 'utf8' },
    );
  const result = run();
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    sha256: digest,
    baselineRows: 1,
    comparisonRows: 1,
    unchanged: 0,
    differences: 1,
  });
  write('comparison.csv', right.replace('51', '51.0'));
  const failed = run();
  expect(failed.status).toBe(1);
  expect(failed.stdout).toBe('');
  expect(failed.stderr).toContain('do not match');
  expect(failed.stderr).not.toContain('private-');
}, 30000);

it('checks the independent digest and recomputes differences even if given the digest of a fabricated result', async () => {
  const forged = canonicalJson({ ...document, unchanged: 1, differences: [] });
  write('comparison.json', forged);
  await expect(checkStatementComparison(directory, digest)).rejects.toThrow(/SHA-256/);
  await expect(checkStatementComparison(directory, hash('sha256', forged))).rejects.toThrow(
    /recomputed/,
  );
});

it('rejects swapped originals, missing files and symbolic links', async () => {
  write('baseline.csv', right);
  write('comparison.csv', left);
  await expect(checkStatementComparison(directory, digest)).rejects.toThrow(/do not match/);
  rmSync(join(directory, 'comparison.csv'));
  await expect(checkStatementComparison(directory, digest)).rejects.toThrow(/regular file/);
  symlinkSync(join(directory, 'baseline.csv'), join(directory, 'comparison.csv'));
  await expect(checkStatementComparison(directory, digest)).rejects.toThrow(/regular file/);
});

it('rejects invalid UTF-8, duplicate IDs and malformed comparison data', async () => {
  writeFileSync(join(directory, 'baseline.csv'), Buffer.from([255]));
  await expect(checkStatementComparison(directory, digest)).rejects.toThrow(/parse baseline/);
  const duplicate = canonicalJson({ ...document, baseline: document.comparison });
  write('comparison.json', duplicate);
  await expect(checkStatementComparison(directory, hash('sha256', duplicate))).rejects.toThrow(
    /different statement/,
  );
  write('comparison.json', '{');
  await expect(checkStatementComparison(directory, hash('sha256', '{'))).rejects.toThrow(
    /metadata/,
  );
});
