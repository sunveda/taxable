import { createHash } from 'node:crypto';
import stableStringify from 'fast-json-stable-stringify';
import type { CalculationResult } from '@svdt/tax-engine';
import type { z } from '@hono/zod-openapi';
import { ReportProvenance, type CalculationSchema } from './schemas';

type Provenance = z.infer<typeof ReportProvenance>;
type Report = z.infer<typeof CalculationSchema>;
type Inputs = Record<keyof Provenance['inputs'], unknown>;
const hashText = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
export const digest = (data: unknown) => hashText(stableStringify(data));

/** Canonical JSON keeps arrays ordered and preserves every Decimal as its exact JSON string. */
export function sealReport(
  payload: CalculationResult &
    Pick<Report, 'transferMatches' | 'reconciliation' | 'unreportedSalesWorksheet'>,
  inputs: Inputs,
): Report {
  const serialized = stableStringify(payload);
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
  const data = JSON.parse(serialized) as Omit<Report, 'provenance'>;
  return { ...data, provenance: { ...base, reportId: digest(base) } };
}

/** Check an exported v1 envelope offline. Component hashes describe the inputs used by the server. */
export function verifyReport(
  value: unknown,
  expectedId?: string,
): { payload: Record<string, unknown>; provenance: Provenance } {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a saved calculation JSON object.');
  const { provenance: raw, ...payload } = value as Record<string, unknown>;
  const parsed = ReportProvenance.safeParse(raw);
  if (!parsed.success) throw new Error('Missing or unsupported calculation provenance.');
  const { reportId, ...base } = parsed.data;
  if (expectedId !== undefined && expectedId !== reportId)
    throw new Error('The report ID differs from the expected ID.');
  if (digest(base) !== reportId) throw new Error('The provenance does not match the report ID.');
  if (digest(payload) !== base.outputHash)
    throw new Error('The saved calculation does not match its output hash.');
  return { payload, provenance: parsed.data };
}
