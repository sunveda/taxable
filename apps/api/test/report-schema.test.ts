import { expect, it } from 'vitest';
import { savedReportProvenance } from '@svdt/tax-engine/report-review';
import fixture from './fixtures/us-2025-calculation.json';

it('registers the API schema when the offline verifier has already initialized', async () => {
  const verified = savedReportProvenance.parse(fixture.provenance);
  const { ReportProvenance } = await import('../src/schemas');
  expect(ReportProvenance.parse(fixture.provenance)).toEqual(verified);
});
