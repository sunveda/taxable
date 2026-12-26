import { snapshotIdPattern, type Calculation } from './api-types';
import { getBackend } from './backend';
import { getCalculation, reportForSession } from './data';
import { openingDigest } from './opening-lot';
import type { Session } from './session';

export type SnapshotKind = 'opening' | 'prices';
export type SnapshotChange = 'apply' | 'clear';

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

// Recalculate the same workspace changing only the selected input. Neither
// calculation is archived and the session is never mutated during a preview.
export async function previewSnapshot(kind: SnapshotKind, id: string, mode: SnapshotChange) {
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
  const current = kind === 'prices' ? session.priceId : session.openingIds[currency];
  if ((mode === 'clear') !== (id === current) || !before?.provenance || !verified(before, session))
    return null;
  const proposed = mode === 'clear' ? null : id;
  const next =
    kind === 'prices'
      ? { ...session, priceId: proposed }
      : { ...session, openingIds: { ...session.openingIds, [currency]: proposed } };
  const after = await reportForSession(next);
  const inputs = before.provenance.inputs;
  if (
    !after.provenance ||
    !verified(after, next) ||
    before.engineVersion !== after.engineVersion ||
    before.rulePack.version !== after.rulePack.version ||
    before.rulePack.status !== after.rulePack.status ||
    before.timeZone !== after.timeZone ||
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
