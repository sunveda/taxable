import {
  dec,
  formatLocalDate,
  localDate,
  sum,
  type BrokerStatementLine,
  type Decimal,
} from '@svdt/domain';
import { brokerWorksheetEntry } from './broker-worksheet';
import type { CalculationResult, Disposal } from './types';

/** Inclusive comparison tolerance in USD, applied after adding the unrounded lot amounts. */
const CENT = dec('0.01');
export type BrokerLineStatus =
  | 'matched'
  | 'proceeds_mismatch'
  | 'basis_mismatch'
  | 'basis_missing_noncovered'
  | 'basis_not_provided'
  | 'not_in_engine'
  | 'needs_review'
  | 'aggregate_review'
  | 'engine_issue';
export interface Comparison {
  sourceLine: number;
  statuses: BrokerLineStatus[];
  disposalIds: string[];
  engineProceeds: string | null;
  engineBasis: string | null;
  proceedsDifference: string | null;
  basisDifference: string | null;
}
interface Candidate {
  parts: Disposal[];
  proceeds: Decimal;
  basis: Decimal;
}
function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Find the start or the exclusive end of a proceeds range in a sorted group. */
function bound(bucket: Candidate[], amount: Decimal, upper: boolean) {
  let lo = 0,
    hi = bucket.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const cmp = bucket[mid]!.proceeds.cmp(amount);
    if (cmp < 0 || (upper && cmp === 0)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const dayKey = (asset: string, day: string | null) => JSON.stringify([asset, day]);
const bucketKey = (day: string, quantity: Decimal, acquired: string | null) =>
  JSON.stringify([day, quantity.toFixed(), acquired]);
function indexDisposals(disposals: Disposal[], localDay: (ts: string) => string) {
  const days = new Set<string>();
  const byEvent = new Map<string, Disposal[]>();
  for (const d of disposals) {
    days.add(dayKey(d.asset, localDay(d.disposedAt)));
    append(byEvent, JSON.stringify([d.asset, d.eventId, d.kind]), d);
  }

  // Broker rows may report a whole sale, a single lot, or the lots bought on one date.
  // Every candidate is contained in one event; independent sales are never combined.
  const buckets = new Map<string, Candidate[]>();
  function index(parts: Disposal[], acquired: string | null) {
    const first = parts[0]!;
    const day = dayKey(first.asset, localDay(first.disposedAt));
    const quantity = sum(parts.map((p) => p.quantity));
    const candidate = {
      parts,
      proceeds: sum(parts.map((p) => p.proceeds.minus(p.sellingCosts))),
      basis: sum(parts.map((p) => p.costBasis)),
    };
    append(buckets, bucketKey(day, quantity, null), candidate);
    if (acquired) append(buckets, bucketKey(day, quantity, acquired), candidate);
  }
  for (const parts of byEvent.values()) {
    const byAcquired = new Map<string | null, Disposal[]>();
    for (const p of parts) append(byAcquired, p.acquiredAt ? localDay(p.acquiredAt) : null, p);
    for (const [date, group] of byAcquired) {
      index(group, date);
      if (group.length > 1) for (const part of group) index([part], date);
    }
    if (byAcquired.size > 1) index(parts, null);
  }
  for (const bucket of buckets.values()) bucket.sort((a, b) => a.proceeds.cmp(b.proceeds));

  return { days, buckets };
}

// Resolve a group of proposed matches together so source-line ordering never breaks a tie.
function settle(proposals: (Candidate | null)[], contested: Set<string>) {
  const seen = new Set<string>();
  for (const candidate of proposals) {
    if (!candidate) continue;
    for (const part of candidate.parts) {
      if (seen.has(part.id)) contested.add(part.id);
      seen.add(part.id);
    }
  }
  const accepted = proposals.map((c) =>
    c && c.parts.every((p) => !contested.has(p.id)) ? c : null,
  );
  proposals.forEach((c, i) => {
    if (c && !accepted[i]) for (const p of c.parts) contested.add(p.id);
  });
  return accepted;
}

function selectCandidates(
  lines: readonly BrokerStatementLine[],
  days: Set<string>,
  buckets: Map<string, Candidate[]>,
) {
  const contested = new Set<string>();
  const uncertainDays = new Set<string>();
  const aggregates = new Set<string>();
  const deferred = new Map<number, Candidate[]>();
  const disputedRanges = new Map<Candidate[], Int32Array>();
  const preferred = lines.map((line, i) => {
    const day = dayKey(line.asset, line.dateSold);
    if (line.kind === 'aggregate') {
      aggregates.add(line.asset);
      return null;
    }
    const bucket = buckets.get(bucketKey(day, dec(line.quantity), line.dateAcquired));
    if (!bucket) {
      if (days.has(day)) uncertainDays.add(day);
      return null;
    }
    const proceeds = dec(line.proceeds);
    const low = bound(bucket, proceeds.minus(CENT), false);
    const high = bound(bucket, proceeds.plus(CENT), true);
    if (low === high) {
      deferred.set(i, bucket);
      return null;
    }
    if (high - low === 1) return bucket[low]!;
    // Count overlapping ranges once per bucket, including repeated identical broker lines.
    let ranges = disputedRanges.get(bucket);
    if (!ranges) {
      ranges = new Int32Array(bucket.length + 1);
      disputedRanges.set(bucket, ranges);
    }
    ranges[low] = ranges[low]! + 1;
    ranges[high] = ranges[high]! - 1;
    return null;
  });
  for (const [bucket, ranges] of disputedRanges) {
    let overlaps = 0;
    for (const [i, candidate] of bucket.entries()) {
      overlaps += ranges[i]!;
      if (overlaps > 0) for (const part of candidate.parts) contested.add(part.id);
    }
  }
  const proposals = settle(preferred, contested);
  // A row with different proceeds can claim only one remaining unambiguous candidate.
  // Keep the eligible sets fixed until every row has been considered.
  const reserved = new Set(contested);
  for (const c of proposals) if (c) for (const p of c.parts) reserved.add(p.id);
  const eligible = new Map<Candidate[], Candidate[]>();
  const disputed = new Set<Candidate[]>();
  const fallback = lines.map((_, i) => {
    const bucket = deferred.get(i);
    if (!bucket) return null;
    let remaining = eligible.get(bucket);
    if (!remaining) {
      remaining = bucket.filter((c) => c.parts.every((p) => !reserved.has(p.id)));
      eligible.set(bucket, remaining);
    }
    if (remaining.length === 1) return remaining[0]!;
    disputed.add(remaining);
    return null;
  });
  for (const group of disputed) for (const c of group) for (const p of c.parts) contested.add(p.id);
  const recovered = settle(fallback, contested);
  return {
    proposals: proposals.map((c, i) => c ?? recovered[i]),
    contested,
    uncertainDays,
    aggregates,
  };
}

/** Index the account once when comparing several independent broker statements. */
export function brokerMatcher(disposals: Disposal[], localDay: (ts: string) => string) {
  const { days, buckets } = indexDisposals(disposals, localDay);
  return (lines: readonly BrokerStatementLine[]) => {
    const { proposals, contested, uncertainDays, aggregates } = selectCandidates(
      lines,
      days,
      buckets,
    );
    const paired = new Set<string>();
    for (const candidate of proposals)
      if (candidate) for (const part of candidate.parts) paired.add(part.id);
    const unpaired = disposals
      .filter((d) => !paired.has(d.id))
      .map((d) => ({
        disposalId: d.id,
        status:
          contested.has(d.id) ||
          uncertainDays.has(dayKey(d.asset, localDay(d.disposedAt))) ||
          aggregates.has(d.asset)
            ? ('needs_review' as const)
            : ('not_on_form' as const),
      }));
    return { days, proposals, paired, unpaired };
  };
}

/** Includes provisional source lots and their transfer descendants. */
export function disposalIssuePredicate(result: CalculationResult) {
  const issueEvents = new Set(result.issues.flatMap((issue) => issue.eventIds));
  const unscoped = result.issues.filter((issue) => issue.eventIds.length === 0);
  const uncertainAssets = new Set(unscoped.map((issue) => issue.asset));
  const uncertainLots = new Set<string>();
  // The engine emits a parent lot before any child created by a transfer.
  for (const lot of result.lots) {
    if (
      (lot.eventId && issueEvents.has(lot.eventId)) ||
      (lot.parentLotId && uncertainLots.has(lot.parentLotId))
    )
      uncertainLots.add(lot.id);
  }
  return (p: Disposal) =>
    p.basisShortfall ||
    uncertainAssets.has(null) ||
    uncertainAssets.has(p.asset) ||
    issueEvents.has(p.eventId) ||
    (p.lotId !== null && uncertainLots.has(p.lotId));
}

export function reconcileBrokerStatement(
  result: CalculationResult,
  account: string,
  lines: readonly BrokerStatementLine[],
) {
  if (result.rulePack.id !== 'us' || result.reportingCurrency !== 'USD')
    throw new Error('Broker statement reconciliation requires a US calculation in USD.');
  const localDay = (ts: string) => formatLocalDate(localDate(ts, result.timeZone));
  const disposals = result.disposals.filter(
    (d) => d.accountId === account && d.taxYear === result.taxYear,
  );
  const { days, proposals, unpaired } = brokerMatcher(disposals, localDay)(lines);
  const hasIssue = disposalIssuePredicate(result);
  const comparisons = lines.map((line, i): Comparison => {
    const row: Comparison = {
      sourceLine: line.sourceLine,
      statuses: [],
      disposalIds: [],
      engineProceeds: null,
      engineBasis: null,
      proceedsDifference: null,
      basisDifference: null,
    };
    const day = dayKey(line.asset, line.dateSold);
    const candidate = proposals[i];
    if (!candidate) {
      row.statuses.push(
        line.kind === 'aggregate'
          ? 'aggregate_review'
          : days.has(day)
            ? 'needs_review'
            : 'not_in_engine',
      );
      return row;
    }
    row.disposalIds = candidate.parts.map((p) => p.id);
    row.engineProceeds = candidate.proceeds.toFixed();
    row.engineBasis = candidate.basis.toFixed();
    const proceedsDelta = dec(line.proceeds).minus(candidate.proceeds);
    row.proceedsDifference = proceedsDelta.toFixed();
    if (proceedsDelta.abs().gt(CENT)) row.statuses.push('proceeds_mismatch');
    if (line.costBasis === null)
      row.statuses.push(
        line.coverage === 'noncovered' ? 'basis_missing_noncovered' : 'basis_not_provided',
      );
    else {
      const basisDelta = dec(line.costBasis).minus(candidate.basis);
      row.basisDifference = basisDelta.toFixed();
      if (basisDelta.abs().gt(CENT)) row.statuses.push('basis_mismatch');
    }
    if (candidate.parts.some(hasIssue)) row.statuses.push('engine_issue');
    if (!row.statuses.length) row.statuses.push('matched');
    return row;
  });
  return {
    accountName: account,
    toleranceUsd: CENT.toFixed(),
    lines: comparisons,
    form8949Worksheet:
      result.taxYear === 2025
        ? {
            status: 'available' as const,
            entries: lines.map((line, i) =>
              brokerWorksheetEntry(line, comparisons[i]!, proposals[i]?.parts ?? [], localDay),
            ),
          }
        : { status: 'unsupported_year' as const, entries: [] },
    unpairedDisposals: unpaired,
  };
}
