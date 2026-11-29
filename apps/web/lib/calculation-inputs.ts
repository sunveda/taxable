import type { CalculateRequest } from './api-types';
import type { Backend } from './backend';
import { openingCopy } from './opening-balances';
import type { Session } from './session';

/** Apply the selection for the calculation's currency, including US worksheets opened from JP settings. */
export async function calculateForSession(
  backend: Pick<Backend, 'mode' | 'calculate'>,
  session: Session,
  request: CalculateRequest,
) {
  const currency = request.jurisdiction === 'us' ? 'USD' : 'JPY';
  const selected = backend.mode === 'api' ? session.openingIds[currency] : undefined;
  const report = await backend.calculate(session.userId, {
    ...request,
    ...(selected ? { openingBalanceId: selected } : {}),
  });
  if (selected && report.provenance?.inputs.openingPositions !== selected)
    throw new Error(openingCopy(session.lang).mismatch);
  return report;
}
