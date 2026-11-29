import { localDate, type LedgerEvent } from '@svdt/domain';
import type { CalculationResult, Override } from './types';
import stableStringify from 'fast-json-stable-stringify';

type InputName =
  'ledger' | 'overrides' | 'prices' | 'openingPositions' | 'settings' | 'brokerEvidence';
export const canonicalJson = stableStringify;

/** Attach only notes for transactions dated in the selected report year. */
export function reportCorrectionHistory(
  overrides: Override[],
  events: readonly LedgerEvent[],
  report: Pick<CalculationResult, 'timeZone' | 'taxYear'>,
) {
  if (!overrides.length) return {};
  const corrected = new Set(overrides.map((o) => o.eventId));
  const inYear = new Set(
    events
      .filter(
        (e) =>
          corrected.has(e.id) && localDate(e.timestamp, report.timeZone).year === report.taxYear,
      )
      .map((e) => e.id),
  );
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
