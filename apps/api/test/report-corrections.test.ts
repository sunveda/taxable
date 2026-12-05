import { hash } from 'node:crypto';
import { correctionSchedule } from '@svdt/importers/accountant-csv';
import { fingerprintReport } from '@svdt/tax-engine/report-provenance';
import { describe, expect, it } from 'vitest';
import { checkReportCorrections } from '../src/report-corrections';

function verify(payload: Parameters<typeof correctionSchedule>[0]) {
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
    check: (text = csv, id = provenance.reportId) =>
      checkReportCorrections({ ...payload, provenance }, Buffer.from(text), id),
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
