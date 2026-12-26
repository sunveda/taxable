import { hash } from 'node:crypto';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { snapshotIdPattern } from './api-types';
import { getBackend } from './backend';
import { getCalculation } from './data';
import { openingTarget, type OpeningDeclaration } from './opening-balances';

export const openingDigest = (value: unknown) => hash('sha256', canonicalJson(value));

// Resolve the rank against the whole calculation again on submit. The browser
// supplies neither the target identifiers nor the lots being carried forward.
export async function openingLotContext(report: unknown, rank: unknown) {
  const backend = getBackend();
  if (
    backend.mode !== 'api' ||
    backend.readOnly ||
    typeof report !== 'string' ||
    !snapshotIdPattern.test(report) ||
    typeof rank !== 'string' ||
    !/^[1-9]\d*$/.test(rank) ||
    !Number.isSafeInteger(Number(rank))
  )
    return null;
  const { session, calc } = await getCalculation();
  if (!calc || calc.provenance?.reportId !== report) return null;
  const issue = calc.issues[Number(rank) - 1];
  const target = issue && openingTarget(issue);
  if (!issue || !target) return null;
  const currency = calc.reportingCurrency;
  if (currency !== 'USD' && currency !== 'JPY') return null;
  const base = session.openingIds[currency];
  if (calc.provenance.inputs.openingPositions !== (base ?? openingDigest([]))) return null;
  let positions: OpeningDeclaration['positions'] = [];
  if (base) {
    const previous = await backend.getOpening(session.userId, base);
    if (
      previous.id !== base ||
      previous.currency !== currency ||
      previous.positionCount !== previous.positions.length ||
      openingDigest({ currency, positions: previous.positions }) !== base
    )
      return null;
    positions = previous.positions;
  }
  const existing = positions.find(
    (p) => p.accountId === target.accountId && p.asset === target.asset,
  );
  return {
    backend,
    userId: session.userId,
    report,
    rank,
    issue,
    target,
    existing,
    base,
    positions,
    currency,
    taxYear: calc.taxYear,
  } as const;
}
