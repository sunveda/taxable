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
