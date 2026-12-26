import { spawnSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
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

const bundle = {
  'comparison.json': strToU8(json),
  'baseline.csv': strToU8(left),
  'comparison.csv': strToU8(right),
};
function archive(bytes: Uint8Array) {
  const path = join(directory, 'private-account.zip');
  writeFileSync(path, bytes);
  return path;
}

it('checks the download in memory with no extracted files and the same output as the folder', async () => {
  const expected = await checkStatementComparison(directory, digest);
  for (const name of Object.keys(bundle)) rmSync(join(directory, name));
  for (const level of [0, 1] as const) {
    const path = archive(zipSync(bundle, { level }));
    await expect(checkStatementComparison(path, digest)).resolves.toEqual(expected);
    expect(readdirSync(directory)).toEqual(['private-account.zip']);
  }
});

it('checks the independent checksum and both original CSVs inside the ZIP', async () => {
  const path = archive(zipSync(bundle));
  await expect(checkStatementComparison(path, '0'.repeat(64))).rejects.toThrow(/SHA-256/);
  archive(zipSync({ ...bundle, 'comparison.csv': strToU8(left) }));
  await expect(checkStatementComparison(path, digest)).rejects.toThrow(/do not match/);
});

it('rejects invalid ZIP structure, extra files, oversized CSVs and repeated names', async () => {
  const duplicate = Buffer.from(
    zipSync({
      'comparison.json': bundle['comparison.json'],
      'comparison.csv': bundle['comparison.csv'],
      'comparison.txt': strToU8(left),
    }),
  );
  for (const bytes of [
    zipSync(bundle).slice(0, -3),
    zipSync({ 'comparison.json': bundle['comparison.json'] }),
    zipSync({
      ...bundle,
      'baseline.csv': [bundle['baseline.csv'], { os: 3, attrs: (0o120777 << 16) >>> 0 }],
    }),
    zipSync({ ...bundle, 'comparison.json': new Uint8Array(5 * 1024 * 1024 + 1) }),
    new Uint8Array(8 * 1024 * 1024 + 1),
    zipSync({ ...bundle, 'private-extra': strToU8('private-sale') }),
    zipSync({ ...bundle, 'baseline.csv': new Uint8Array(1024 * 1024 + 1) }),
    Buffer.from(
      duplicate.toString('latin1').replaceAll('comparison.txt', 'comparison.csv'),
      'latin1',
    ),
  ]) {
    await expect(checkStatementComparison(archive(bytes), digest)).rejects.toThrow(
      /^Invalid statement comparison ZIP\.$/,
    );
  }
});

it('rejects a changed local filename, corrupt CRC and symbolic links', async () => {
  const bytes = Buffer.from(zipSync(bundle));
  const changed = Buffer.from(bytes);
  changed[changed.indexOf('baseline.csv')] = 0x41;
  await expect(checkStatementComparison(archive(changed), digest)).rejects.toThrow(
    /Invalid statement comparison ZIP/,
  );
  const central = bytes.indexOf(Buffer.from('504b0102', 'hex'));
  bytes.writeUInt32LE(0, central + 16);
  const path = archive(bytes);
  await expect(checkStatementComparison(path, digest)).rejects.toThrow(
    /Invalid statement comparison ZIP/,
  );
  archive(zipSync(bundle));
  const link = join(directory, 'link.zip');
  symlinkSync(path, link);
  await expect(checkStatementComparison(link, digest)).rejects.toThrow(/regular file/);
});

it('checks the data even when local and central checksums agree with each other', async () => {
  const bytes = Buffer.from(zipSync(bundle));
  const central = bytes.indexOf(Buffer.from('504b0102', 'hex'));
  bytes.writeUInt32LE(0, 14);
  bytes.writeUInt32LE(0, central + 16);
  await expect(checkStatementComparison(archive(bytes), digest)).rejects.toThrow(
    /Invalid statement comparison ZIP/,
  );
});

it('keeps broken archive names, paths and entries out of CLI errors', () => {
  const path = archive(zipSync({ ...bundle, 'private-sale': strToU8('private-value') }));
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/report-cli.ts', 'check-statement-comparison', path, digest],
    { encoding: 'utf8' },
  );
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr.trim()).toBe('Invalid statement comparison ZIP.');
}, 30000);
