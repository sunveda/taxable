import { hash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from '@hono/zod-openapi';
import { compareBrokerStatements, parseBrokerStatement } from '@svdt/importers';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';

const source = z.object({ id: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i) });
const metadata = z.object({
  format: z.literal('svdt-broker-comparison-v1'),
  accountName: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
  taxYear: z.number().int().min(2025).max(9999),
  baseline: source,
  comparison: source,
});

export async function checkStatementComparison(directory: string, expected: string) {
  if (!/^[0-9a-f]{64}$/.test(expected))
    throw new Error('Expected the comparison SHA-256 saved from the page.');
  async function file(name: string) {
    const path = join(directory, name);
    try {
      if (!(await lstat(path)).isFile()) throw new Error();
      return await readFile(path);
    } catch {
      throw new Error('Expected a readable regular file for ' + name + '.');
    }
  }
  const saved = await file('comparison.json');
  if (hash('sha256', saved) !== expected)
    throw new Error('Comparison JSON differs from the expected SHA-256.');
  const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const pair = (() => {
    try {
      return metadata.parse(JSON.parse(decode(saved)));
    } catch {
      throw new Error('Invalid statement comparison metadata.');
    }
  })();
  if (pair.baseline.id.toLowerCase() === pair.comparison.id.toLowerCase())
    throw new Error('Expected two different statement IDs.');
  async function original(name: 'baseline' | 'comparison') {
    const bytes = await file(name + '.csv');
    try {
      return {
        id: pair[name].id,
        sha256: hash('sha256', bytes),
        lines: parseBrokerStatement(decode(bytes), pair.taxYear),
      };
    } catch {
      throw new Error('Could not parse ' + name + '.csv for the selected year.');
    }
  }
  const baseline = await original('baseline');
  const comparison = await original('comparison');
  const { document } = compareBrokerStatements(
    pair.accountName,
    pair.taxYear,
    baseline,
    comparison,
  );
  if (!saved.equals(Buffer.from(canonicalJson(document))))
    throw new Error(
      'The original files or the recomputed differences do not match comparison.json.',
    );
  return {
    sha256: expected,
    baselineRows: baseline.lines.length,
    comparisonRows: comparison.lines.length,
    unchanged: document.unchanged,
    differences: document.differences.length,
  };
}
