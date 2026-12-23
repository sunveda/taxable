'use server';

import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { ApiError, snapshotIdPattern, type Calculation } from '../../../lib/api-types';
import { getBackend } from '../../../lib/backend';
import { calculateForSession } from '../../../lib/calculation-inputs';
import { getCalculation, workspaceReportRequest } from '../../../lib/data';
import { readPrior } from './prior';

export async function reviewLots(
  baseline: string,
  currentChoices: NonNullable<Calculation['specificIdentifications']>,
  archiveReportId?: string,
  from?: string,
): Promise<{ report: Calculation } | { error: 'changed' | 'invalid' | 'unavailable' | 'source' }> {
  try {
    const backend = getBackend();
    if (backend.mode !== 'api' || backend.readOnly) return { error: 'unavailable' };
    if (
      typeof baseline !== 'string' ||
      !snapshotIdPattern.test(baseline) ||
      (archiveReportId !== undefined &&
        (typeof archiveReportId !== 'string' || !snapshotIdPattern.test(archiveReportId))) ||
      !Array.isArray(currentChoices) ||
      (!currentChoices.length && from === undefined)
    )
      return { error: 'invalid' };
    const { session, calc } = await getCalculation();
    if (!calc || session.jurisdiction !== 'us' || calc.provenance?.reportId !== baseline)
      return { error: 'changed' };
    const prior = from === undefined ? null : await readPrior(backend, session.userId, calc, from);
    if (from !== undefined && !prior) return { error: 'source' };
    const choices = prior ? [...prior.choices, ...currentChoices] : currentChoices;
    const report = await calculateForSession(backend, session, {
      ...workspaceReportRequest(session),
      specificIdentifications: choices,
      ...(archiveReportId ? { archiveReportId } : {}),
    });
    // An older API can silently strip a new request field. Never label its fallback as identified.
    if (
      !report.provenance ||
      report.engineVersion !== calc.engineVersion ||
      report.rulePack.version !== calc.rulePack.version ||
      report.timeZone !== calc.timeZone ||
      report.taxYear !== calc.taxYear ||
      report.rulePack.id !== calc.rulePack.id ||
      (['ledger', 'prices', 'openingPositions', 'overrides', 'brokerEvidence'] as const).some(
        (key) => report.provenance!.inputs[key] !== calc.provenance!.inputs[key],
      ) ||
      canonicalJson(report.specificIdentifications) !== canonicalJson(choices) ||
      (archiveReportId && report.provenance.reportId !== archiveReportId)
    )
      return { error: 'changed' };
    return { report };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 'report_changed') return { error: 'changed' };
      if (error.code === 'invalid_lot_identification' || error.status === 400)
        return { error: 'invalid' };
    }
    return { error: 'unavailable' };
  }
}
