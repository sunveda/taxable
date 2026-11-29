import type { CalculateRequest } from './api-types';
import type { Backend } from './backend';
import { priceCopy } from './price-snapshots';
import { openingCopy } from './opening-balances';
import type { Session } from './session';

/** Apply the selection for the calculation's currency, including US worksheets opened from JP settings. */
export function selectedInputs(session: Session, request: CalculateRequest, mode: Backend['mode']) {
  const currency = request.jurisdiction === 'us' ? 'USD' : 'JPY';
  const opening = mode === 'api' ? session.openingIds[currency] : null;
  const prices = mode === 'api' ? session.priceId : null;
  return {
    ...request,
    ...(prices ? { priceSnapshotId: prices } : {}),
    ...(opening ? { openingBalanceId: opening } : {}),
  };
}

export async function calculateForSession(
  backend: Pick<Backend, 'mode' | 'calculate'>,
  session: Session,
  request: CalculateRequest,
) {
  const inputs = selectedInputs(session, request, backend.mode);
  const report = await backend.calculate(session.userId, inputs);
  const { openingBalanceId: selected, priceSnapshotId: prices } = inputs;
  if (selected && report.provenance?.inputs.openingPositions !== selected)
    throw new Error(openingCopy(session.lang).mismatch);
  if (prices && report.provenance?.inputs.prices !== prices)
    throw new Error(priceCopy(session.lang).mismatch);
  return report;
}
