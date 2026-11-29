import { createHash } from 'node:crypto';
import type { Calculation, Disposal } from '../../lib/api-types';

/** Disposal ids identify a position within an event and can survive a change in lot selection. */
export function basisKey(calc: Calculation, row: Disposal): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        calc.rulePack.id,
        calc.rulePack.version,
        calc.taxYear,
        calc.methods[row.asset],
        calc.reportingCurrency,
        row.id,
        row.lotId,
        row.asset,
        row.accountId,
        row.disposedAt,
        row.acquiredAt,
        row.quantity,
        row.costBasis,
      ]),
    )
    .digest('base64url');
}
