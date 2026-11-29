import { dec, roundTo, type BrokerStatementLine, type Decimal } from '@svdt/domain';
import { us } from '@svdt/rule-packs';
import type { Comparison } from './reconcile';
import type { Disposal } from './types';

type ReviewReason =
  | 'unresolved_match'
  | 'engine_issue'
  | 'holding_period'
  | 'basis_reporting_unknown'
  | 'reported_basis_missing'
  | 'proceeds_difference';

interface WorksheetColumns {
  box: 'G' | 'H' | 'J' | 'K';
  description: string;
  dateAcquired: string;
  dateSold: string;
  proceeds: string;
  costBasis: string;
  adjustmentCode: 'B' | null;
  adjustment: string | null;
  gain: string;
}

type WorksheetEntry =
  | { sourceLine: number; status: 'needs_review'; reason: ReviewReason }
  | { sourceLine: number; status: 'draft' | 'verify_basis_correction'; columns: WorksheetColumns };

const usd = (value: Decimal) =>
  roundTo(value, us.reportRounding.decimalPlaces, us.reportRounding.mode);

/** 2025 instructions for Form 8949, columns (b), (d)–(h) and the code B worksheet. */
export function brokerWorksheetEntry(
  line: BrokerStatementLine,
  comparison: Comparison,
  parts: Disposal[],
  localDay: (ts: string) => string,
): WorksheetEntry {
  const { sourceLine } = line;
  const review = (reason: ReviewReason): WorksheetEntry => ({
    sourceLine,
    status: 'needs_review',
    reason,
  });
  if (
    !parts.length ||
    !line.dateSold ||
    comparison.engineBasis === null ||
    comparison.engineProceeds === null
  )
    return review('unresolved_match');
  if (comparison.statuses.includes('engine_issue')) return review('engine_issue');
  const term = parts[0]!.term;
  const dates = new Set<string>();
  for (const p of parts) {
    if (!term || p.term !== term || !p.acquiredAt) return review('holding_period');
    dates.add(localDay(p.acquiredAt));
  }
  if (line.basisReported === null) return review('basis_reporting_unknown');
  if (line.basisReported && line.costBasis === null) return review('reported_basis_missing');
  const proceeds = usd(dec(line.proceeds));
  if (!proceeds.eq(usd(dec(comparison.engineProceeds)))) return review('proceeds_difference');

  const ledgerBasis = usd(dec(comparison.engineBasis));
  const brokerBasis = line.costBasis === null ? null : usd(dec(line.costBasis));
  const correction = brokerBasis !== null && !brokerBasis.eq(ledgerBasis);
  const costBasis = line.basisReported && brokerBasis !== null ? brokerBasis : ledgerBasis;
  const adjustment = costBasis.minus(ledgerBasis);
  return {
    sourceLine,
    status: correction ? 'verify_basis_correction' : 'draft',
    columns: {
      box: term === 'long' ? (line.basisReported ? 'J' : 'K') : line.basisReported ? 'G' : 'H',
      description: [dec(line.quantity).toFixed(), line.asset, line.saleTransactionId]
        .filter(Boolean)
        .join(' '),
      dateAcquired: dates.size === 1 ? [...dates][0]! : 'VARIOUS',
      dateSold: line.dateSold,
      proceeds: proceeds.toFixed(2),
      costBasis: costBasis.toFixed(2),
      adjustmentCode: correction ? 'B' : null,
      adjustment: correction ? adjustment.toFixed(2) : null,
      gain: proceeds.minus(costBasis).plus(adjustment).toFixed(2),
    },
  };
}
