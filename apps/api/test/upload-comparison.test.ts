import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { compareUploadSummaries } from '../src/upload-comparison';

const sample = {
  format: 'svdt-uploads-v1',
  imports: { count: 1, sha256: '1'.repeat(64) },
  brokerStatements: { count: 0, sha256: '2'.repeat(64) },
};

it('does not treat empty baselines or malformed summaries as a verified copy', () => {
  const empty = { ...sample, imports: { ...sample.imports, count: 0 } };
  expect(() => compareUploadSummaries(empty, empty)).toThrow(/at least one upload/);
  expect(compareUploadSummaries(sample, empty).match).toBe(false);
  const statements = { ...empty, brokerStatements: { ...sample.brokerStatements, count: 1 } };
  expect(compareUploadSummaries(statements, statements).match).toBe(true);
  for (const invalid of [
    null,
    { ...sample, format: 'svdt-ledger-v1' },
    { ...sample, extra: 'private' },
    { ...sample, imports: { ...sample.imports, count: -1 } },
    { ...sample, imports: { ...sample.imports, sha256: 'wrong' } },
    { ...sample, brokerStatements: { ...sample.brokerStatements, client: 'private' } },
  ])
    expect(() => compareUploadSummaries(sample, invalid)).toThrow(
      /^After must be a complete svdt-uploads-v1 summary\.$/,
    );
});

it('compares distinct files without printing checksums and detects same-count differences', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-uploads-'));
  try {
    const first = join(dir, 'first.json');
    const second = join(dir, 'second.json');
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    const run = (value: unknown) => {
      writeFileSync(second, JSON.stringify(value));
      return spawnSync(
        process.execPath,
        ['--import', 'tsx', cli, 'compare-uploads', first, second],
        { encoding: 'utf8' },
      );
    };
    writeFileSync(first, JSON.stringify(sample));
    const identical = run(sample);
    expect(identical.status, identical.stderr).toBe(0);
    expect(JSON.parse(identical.stdout).match).toBe(true);
    const changed = run({ ...sample, imports: { count: 1, sha256: 'f'.repeat(64) } });
    expect(changed.status).toBe(2);
    expect(JSON.parse(changed.stdout)).toEqual({
      match: false,
      imports: { before: 1, after: 1, match: false },
      brokerStatements: { before: 0, after: 0, match: true },
    });
    expect(run({ error: 'private' })).toMatchObject({
      status: 1,
      stdout: '',
      stderr: expect.stringMatching(/^After must be a complete svdt-uploads-v1 summary\.\s*$/),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
