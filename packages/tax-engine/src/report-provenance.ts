import stableStringify from 'fast-json-stable-stringify';

type InputName =
  'ledger' | 'overrides' | 'prices' | 'openingPositions' | 'settings' | 'brokerEvidence';
export const canonicalJson = stableStringify;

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
