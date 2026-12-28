import { localDate, type LedgerEvent } from '@svdt/domain';
import type { CalculationResult, Override } from './types';
import stableStringify from 'fast-json-stable-stringify';

type InputName =
  'ledger' | 'overrides' | 'prices' | 'openingPositions' | 'settings' | 'brokerEvidence';
export const canonicalJson = stableStringify;

/** Attach only notes for transactions dated in the selected report year. */
export function reportCorrectionHistory(
  overrides: Override[],
  calculatedEvents: readonly LedgerEvent[],
  report: Pick<CalculationResult, 'timeZone' | 'taxYear'>,
  sourceEvents: readonly LedgerEvent[] = [],
) {
  if (!overrides.length) return {};
  const undated = new Set(overrides.map((o) => o.eventId));
  const inYear = new Set<string>();
  // Matched transfers have calculation IDs; their original legs keep independent ledger dates.
  for (const events of [calculatedEvents, sourceEvents]) {
    if (!undated.size) break;
    for (const event of events) {
      if (
        undated.delete(event.id) &&
        localDate(event.timestamp, report.timeZone).year === report.taxYear
      ) {
        inYear.add(event.id);
      }
    }
  }
  return { correctionHistory: overrides.filter((o) => inYear.has(o.eventId)) };
}

type CorrectionSourceReport = {
  correctionHistory?: readonly { id: string; eventId: string }[] | undefined;
  correctionSourceEventIds?: readonly string[] | undefined;
  transferMatches: readonly { transferId: string; withdrawalId: string; depositId: string }[];
};

/** Index decisions even without archived CSVs. A transfer decision belongs
 * to both legs, while a leg decision belongs to that leg alone. */
export function correctionsBySource<T extends { eventId: string }>(
  history: readonly T[] | undefined,
  matches: CorrectionSourceReport['transferMatches'],
) {
  const result = new Map<string, T[]>();
  if (!history?.length) return result;
  const transfers = new Map(matches.map((m) => [m.transferId, m]));
  for (const entry of history) {
    const match = transfers.get(entry.eventId);
    const ids = match ? new Set([match.withdrawalId, match.depositId]) : [entry.eventId];
    for (const id of ids) {
      const entries = result.get(id);
      if (entries) entries.push(entry);
      else result.set(id, [entry]);
    }
  }
  return result;
}

/** Keep the saved correction order and, for transfers, the archived source order. */
export function correctionSourceRows(report: CorrectionSourceReport, correctionId?: string) {
  const history = report.correctionHistory;
  const sources = report.correctionSourceEventIds;
  if (!sources?.length || !history?.length) return [];
  const position = new Map(sources.map((id, index) => [id, index]));
  const transfers = new Map(report.transferMatches.map((match) => [match.transferId, match]));
  return history.flatMap(({ id, eventId }) => {
    if (correctionId !== undefined && correctionId !== id) return [];
    const transfer = transfers.get(eventId);
    const candidates = transfer ? [transfer.withdrawalId, transfer.depositId] : [eventId];
    return candidates
      .filter((source) => position.has(source))
      .sort((a, b) => position.get(a)! - position.get(b)!)
      .map(
        (sourceEventId) =>
          ({
            overrideId: id,
            eventId,
            sourceEventId,
            sourceRole: transfer
              ? sourceEventId === transfer.withdrawalId
                ? 'withdrawal'
                : 'deposit'
              : 'direct',
          }) as const,
      );
  });
}

/** Preserve issue event order and expand matched transfers withdrawal first.
 * A repeated source keeps its first position, even when referenced by two events. */
export function issueSourceRows(
  eventIds: readonly string[],
  matches: CorrectionSourceReport['transferMatches'],
) {
  const rows: {
    eventId: string;
    sourceEventId: string;
    sourceRole: 'direct' | 'withdrawal' | 'deposit';
  }[] = [];
  const seen = new Set<string>();
  const referenced = new Set(eventIds);
  const pairs = new Map<string, (typeof matches)[number]>();
  for (const match of matches) {
    if (!referenced.has(match.transferId)) continue;
    if (pairs.has(match.transferId) || match.withdrawalId === match.depositId) return null;
    pairs.set(match.transferId, match);
  }
  for (const eventId of eventIds) {
    const match = pairs.get(eventId);
    const sources = match ? [match.withdrawalId, match.depositId] : [eventId];
    for (const sourceEventId of sources) {
      if (typeof sourceEventId !== 'string' || !sourceEventId.trim()) return null;
      if (seen.has(sourceEventId)) continue;
      seen.add(sourceEventId);
      rows.push({
        eventId,
        sourceEventId,
        sourceRole: !match
          ? 'direct'
          : sourceEventId === match.withdrawalId
            ? 'withdrawal'
            : 'deposit',
      });
    }
  }
  return rows;
}

// The same transaction may back several different ranks in a queue.
export function issueSourceSelection(rank: number, source: number, evidence: unknown) {
  return { format: 'svdt-issue-source-v1', rank, source, evidence };
}

export function correctionSourceIds(report: CorrectionSourceReport, correctionId: string) {
  return correctionId
    ? correctionSourceRows(report, correctionId).map((row) => row.sourceEventId)
    : [];
}

/** Explain missing correction targets that are still present as source legs of a matched transfer. */
export function reportMatchedSourceCorrections(
  report: Pick<CalculationResult, 'issues' | 'overrides'>,
  matches: readonly { transferId: string; withdrawalId: string; depositId: string }[],
) {
  if (!matches.length || !report.overrides.some((outcome) => outcome.status === 'event_not_found'))
    return {};
  const bySource = new Map<string, string>();
  for (const match of matches) {
    bySource.set(match.withdrawalId, match.transferId);
    bySource.set(match.depositId, match.transferId);
  }
  return {
    overrides: report.overrides.map((outcome) =>
      outcome.status === 'event_not_found' && bySource.has(outcome.eventId)
        ? { ...outcome, reason: 'matched_transfer_source' }
        : outcome,
    ),
    issues: report.issues.map((issue) => {
      if (issue.kind !== 'orphaned_override') return issue;
      const eventId = issue.params['eventId'];
      const transferId = eventId && bySource.get(eventId);
      if (!transferId) return issue;
      return {
        ...issue,
        message: `Correction ${issue.params['overrideId']} was not applied because transaction ${eventId} is part of matched transfer ${transferId}.`,
        params: { ...issue.params, reason: 'matched_transfer_source', transferId },
      };
    }),
  };
}

/** Canonical JSON keeps arrays ordered and preserves every Decimal as its exact JSON string. */
export function fingerprintReport(
  payload: object,
  inputs: Record<InputName, unknown>,
  hashText: (text: string) => string,
) {
  const digest = (data: unknown) => hashText(canonicalJson(data));
  const serialized = canonicalJson(payload);
  const base = {
    format: 'svdt-calculation-v1' as const,
    inputs: {
      ledger: digest(inputs.ledger),
      overrides: digest(inputs.overrides),
      prices: digest(inputs.prices),
      openingPositions: digest(inputs.openingPositions),
      settings: digest(inputs.settings),
      brokerEvidence: digest(inputs.brokerEvidence),
    },
    outputHash: hashText(serialized),
  };
  return { serialized, provenance: { ...base, reportId: digest(base) } };
}

export type CalculationProvenance = ReturnType<typeof fingerprintReport>['provenance'];
