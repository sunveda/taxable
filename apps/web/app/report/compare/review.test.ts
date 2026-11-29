import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { verifyLocalFile, compareVerifiedReports } from './review';

const golden = readFileSync(
  new URL('../../../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
  'utf8',
);
const file = (text: string) => new File([text], 'calculation.json', { type: 'application/json' });
const inputs = {
  ledger: [],
  prices: [],
  openingPositions: [],
  settings: [],
  overrides: [],
  brokerEvidence: [],
};
function report(payload: object, ledger: unknown) {
  const { provenance } = fingerprintReport(payload, { ...inputs, ledger }, (s) =>
    hash('sha256', s),
  );
  return file(JSON.stringify({ ...payload, provenance }));
}

describe('browser report verification', () => {
  it('accepts a separately recorded ID for a saved API report after reformatting', async () => {
    const original = JSON.parse(golden);
    const checked = await verifyLocalFile(
      file(JSON.stringify(original, null, 2)),
      original.provenance.reportId,
    );
    expect(checked.provenance).toEqual(original.provenance);
  });
  it('distinguishes an unexpected ID, changed values, a changed manifest and missing provenance', async () => {
    const original = JSON.parse(golden);
    await expect(verifyLocalFile(file(golden), 'c'.repeat(64))).rejects.toMatchObject({
      code: 'expected',
    });
    await expect(
      verifyLocalFile(file(JSON.stringify({ ...original, taxYear: 2001 })), ''),
    ).rejects.toMatchObject({ code: 'output' });
    original.provenance.inputs.prices = 'd'.repeat(64);
    await expect(verifyLocalFile(file(JSON.stringify(original)), '')).rejects.toMatchObject({
      code: 'fingerprint',
    });
    delete original.provenance;
    await expect(verifyLocalFile(file(JSON.stringify(original)), '')).rejects.toMatchObject({
      code: 'manifest',
    });
  });
  it('preserves exact strings, null, escaped paths and input-only changes', async () => {
    const payload = { summary: { 'a/b~c': '123456789012345678.0123' }, note: null };
    const before = await verifyLocalFile(report(payload, 'first'), '');
    const newSource = await verifyLocalFile(report(payload, 'second'), '');
    expect(compareVerifiedReports(before, newSource)).toMatchObject({
      changedInputs: ['ledger'],
      changes: [],
    });
    const after = await verifyLocalFile(
      report({ summary: { 'a/b~c': '123456789012345678.0124' }, extra: null }, 'second'),
      '',
    );
    expect(compareVerifiedReports(before, after).changes).toEqual([
      { path: '/extra', change: 'added', after: null },
      { path: '/note', change: 'removed', before: null },
      {
        path: '/summary/a~1b~0c',
        change: 'modified',
        before: '123456789012345678.0123',
        after: '123456789012345678.0124',
      },
    ]);
  });
});
