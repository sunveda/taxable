import { snapshotIdPattern, type Calculation } from './api-types';
import { getBackend } from './backend';
import { getCalculation, reportForSession } from './data';
import { openingDigest } from './opening-lot';
import type { Session } from './session';

export type OpeningChange = 'apply' | 'clear';

function verified(report: Calculation, session: Session) {
  const { provenance, ...body } = report;
  if (!provenance || provenance.format !== 'svdt-calculation-v1') return false;
  const { reportId, ...manifest } = provenance;
  const us = session.jurisdiction === 'us';
  const currency = us ? 'USD' : 'JPY';
  return (
    report.reportingCurrency === currency &&
    report.taxYear === session.taxYear &&
    report.rulePack.id === session.jurisdiction &&
    report.summary.model === (us ? 'us_capital_gains' : 'jp_miscellaneous_income') &&
    provenance.inputs.openingPositions === (session.openingIds[currency] ?? openingDigest([])) &&
    provenance.inputs.prices === (session.priceId ?? openingDigest([])) &&
    provenance.outputHash === openingDigest(body) &&
    reportId === openingDigest(manifest)
  );
}

// A report can change between requests. Compare only a single change of opening
// positions, and never request an archived report during a preview.
export async function previewOpeningChange(id: string, mode: OpeningChange) {
  const backend = getBackend();
  if (
    backend.mode !== 'api' ||
    backend.readOnly ||
    typeof id !== 'string' ||
    !snapshotIdPattern.test(id) ||
    (mode !== 'apply' && mode !== 'clear')
  )
    return null;
  const { session, calc: before } = await getCalculation();
  const currency = session.jurisdiction === 'us' ? 'USD' : 'JPY';
  const current = session.openingIds[currency];
  if ((mode === 'clear') !== (id === current) || !before?.provenance || !verified(before, session))
    return null;
  const proposed = mode === 'clear' ? null : id;
  const next = { ...session, openingIds: { ...session.openingIds, [currency]: proposed } };
  const after = await reportForSession(next);
  const inputs = before.provenance.inputs;
  if (
    !after.provenance ||
    !verified(after, next) ||
    (['ledger', 'overrides', 'settings', 'brokerEvidence'] as const).some(
      (key) =>
        !snapshotIdPattern.test(inputs[key]) || inputs[key] !== after.provenance!.inputs[key],
    )
  )
    return null;
  return {
    before,
    after,
    session,
    currency,
    current,
    proposed,
    beforeId: before.provenance.reportId,
    afterId: after.provenance.reportId,
  } as const;
}
