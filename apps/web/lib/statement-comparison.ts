import { hash } from 'node:crypto';
import { compareBrokerStatements } from '@svdt/importers';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import type { Backend } from './backend';
import {
  matchesStatementId,
  statementAccount,
  validStatementYear,
  type Statement,
} from './broker-statements';
import { verifyStatementSource } from './verify-statement-source';

export function sameStatementScope(
  baseline: Statement,
  id: string,
  other: Statement,
  otherId: string,
) {
  return (
    matchesStatementId(baseline, id) &&
    matchesStatementId(other, otherId) &&
    id.toLowerCase() !== otherId.toLowerCase() &&
    typeof baseline.accountName === 'string' &&
    statementAccount.test(baseline.accountName) &&
    validStatementYear(baseline.taxYear) &&
    baseline.accountName === other.accountName &&
    baseline.taxYear === other.taxYear
  );
}

/** Rebuild the complete comparison on download. The page checksum binds the
 * original bytes, order, IDs, account, year and every displayed difference. */
export async function verifiedComparison(
  backend: Backend,
  userId: string,
  baseline: Statement,
  other: Statement,
) {
  const [left, right] = await Promise.all([
    verifyStatementSource(backend, userId, baseline),
    verifyStatementSource(backend, userId, other),
  ]);
  const { diff, document } = compareBrokerStatements(
    baseline.accountName,
    baseline.taxYear,
    baseline,
    other,
  );
  const json = canonicalJson(document);
  return { diff, json, sha256: hash('sha256', json), left, right };
}

export function comparisonFileStem(sha256: string, demo: boolean) {
  return (demo ? 'demo-' : '') + 'broker-comparison-' + sha256.slice(0, 12);
}
