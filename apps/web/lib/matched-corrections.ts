import { ENGINE_VERSION } from '@svdt/tax-engine';
import type { Calculation } from './api-types';
import { canFilterFixes } from './fix-target';

/** Only offer source edits when the deployed engine honors them before pairing. */
export function editableTransfer(
  report: Calculation,
  pair: Calculation['transferMatches'][number],
): report is Calculation & { provenance: NonNullable<Calculation['provenance']> } {
  return (
    report.engineVersion === ENGINE_VERSION &&
    !!report.provenance?.reportId &&
    !!pair.evidence &&
    [pair.withdrawalId, pair.depositId, pair.transferId].every(canFilterFixes)
  );
}
