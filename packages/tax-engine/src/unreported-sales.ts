import { formatLocalDate, localDate, type BrokerStatementLine } from '@svdt/domain';
import { brokerMatcher, disposalIssuePredicate } from './reconcile';
import type { CalculationResult, Disposal } from './types';

type Assessment =
  | { disposalId: string; status: 'reported' }
  | {
      disposalId: string;
      status: 'needs_review';
      reason: 'statement_match' | 'engine_issue' | 'holding_period';
    }
  | {
      status: 'eligible';
      disposal: Disposal;
      columns: {
        box: 'I' | 'L';
        description: string;
        dateAcquired: string;
        dateSold: string;
        proceeds: string;
        costBasis: string;
        gain: string;
        adjustmentCode: null;
        adjustment: null;
      };
    };

/** Proposed 2025 digital-asset rows. Eligibility still requires the taxpayer's confirmation. */
export function assessUnreportedSales(
  result: CalculationResult,
  account: string,
  statements: readonly (readonly BrokerStatementLine[])[],
): Assessment[] {
  if (
    result.rulePack.id !== 'us' ||
    result.reportingCurrency !== 'USD' ||
    result.taxYear !== 2025 ||
    result.summary.model !== 'us_capital_gains'
  )
    throw new RangeError('This worksheet requires a 2025 US calculation in USD.');
  const disposals = result.disposals.filter(
    (d) => d.accountId === account && d.taxYear === result.taxYear,
  );
  const reported = new Set<string>();
  const uncertain = new Set<string>();
  if (statements.length) {
    const day = (ts: string) => formatLocalDate(localDate(ts, result.timeZone));
    const match = brokerMatcher(disposals, day);
    for (const statement of statements) {
      const coverage = match(statement);
      for (const id of coverage.paired) reported.add(id);
      for (const d of coverage.unpaired)
        if (d.status === 'needs_review') uncertain.add(d.disposalId);
    }
  }
  const hasIssue = disposalIssuePredicate(result);
  const lines = new Map(result.summary.form8949.map((line) => [line.disposalId, line]));
  return disposals.map((d): Assessment => {
    const disposalId = d.id;
    if (reported.has(disposalId)) return { disposalId, status: 'reported' };
    if (uncertain.has(disposalId))
      return { disposalId, status: 'needs_review', reason: 'statement_match' };
    if (hasIssue(d)) return { disposalId, status: 'needs_review', reason: 'engine_issue' };
    if (!d.term || !d.acquiredAt)
      return { disposalId, status: 'needs_review', reason: 'holding_period' };
    const line = lines.get(disposalId)!;
    return {
      status: 'eligible',
      disposal: d,
      columns: {
        box: d.term === 'long' ? 'L' : 'I',
        description: d.quantity.toFixed() + ' ' + d.asset,
        dateAcquired: line.dateAcquired,
        dateSold: line.dateSold,
        proceeds: line.proceeds.toFixed(2),
        costBasis: line.costBasis.toFixed(2),
        gain: line.gain.toFixed(2),
        adjustmentCode: null,
        adjustment: null,
      },
    };
  });
}
