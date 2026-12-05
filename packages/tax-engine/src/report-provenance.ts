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

export function correctionSourceIds(
  report: {
    correctionHistory?: readonly { id: string; eventId: string }[] | undefined;
    correctionSourceEventIds?: readonly string[] | undefined;
    transferMatches: readonly { transferId: string; withdrawalId: string; depositId: string }[];
  },
  correctionId: string,
) {
  const sources = report.correctionSourceEventIds ?? [];
  if (!correctionId) return [];
  const entry = report.correctionHistory?.find((entry) => entry.id === correctionId);
  if (!entry) return [];
  const transfer = report.transferMatches.find((match) => match.transferId === entry.eventId);
  return sources.filter((sourceId) =>
    transfer
      ? sourceId === transfer.withdrawalId || sourceId === transfer.depositId
      : sourceId === entry.eventId,
  );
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
