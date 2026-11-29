import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Calculation } from './api-types';
import type { Session } from './session';
import { calculateForSession } from './calculation-inputs';

const sample: Calculation = JSON.parse(
  readFileSync(
    new URL('../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
    'utf8',
  ),
);
const session: Session = {
  userId: 'current',
  lang: 'en',
  jurisdiction: 'jp',
  method: 'TOTAL_AVERAGE',
  taxYear: 2025,
  timeZone: null,
  openingIds: { USD: 'a'.repeat(64), JPY: null },
};
const req = { jurisdiction: 'us', taxYear: 2025 } as const;
describe('selected opening declaration', () => {
  it('uses the worksheet currency independently of the main report jurisdiction', async () => {
    const report = structuredClone(sample);
    report.provenance!.inputs.openingPositions = session.openingIds.USD!;
    const calculate = vi.fn(async () => report);
    expect(await calculateForSession({ mode: 'api', calculate }, session, req)).toBe(report);
    expect(calculate).toHaveBeenCalledWith('current', {
      ...req,
      openingBalanceId: session.openingIds.USD,
    });
  });
  it('rejects a selected input silently ignored by an older API', async () => {
    const legacy = structuredClone(sample);
    delete legacy.provenance;
    for (const report of [sample, legacy]) {
      await expect(
        calculateForSession({ mode: 'api', calculate: async () => report }, session, req),
      ).rejects.toThrow('did not verify');
    }
  });
  it('preserves calculations when this currency has no selection', async () => {
    const calculate = vi.fn(async () => sample);
    await calculateForSession({ mode: 'api', calculate }, session, {
      jurisdiction: 'jp',
      taxYear: 2025,
    });
    expect(calculate).toHaveBeenCalledWith('current', { jurisdiction: 'jp', taxYear: 2025 });
  });
});
