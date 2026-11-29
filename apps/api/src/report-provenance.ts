import { hash } from 'node:crypto';
import { canonicalJson, fingerprintReport } from '@svdt/tax-engine/report-provenance';
import type { CalculationResult } from '@svdt/tax-engine';
import type { z } from '@hono/zod-openapi';
import { ReportProvenance, type CalculationSchema } from './schemas';

type Provenance = z.infer<typeof ReportProvenance>;
type Report = z.infer<typeof CalculationSchema>;
type Inputs = Record<keyof Provenance['inputs'], unknown>;
const sha256 = (text: string) => hash('sha256', text);
export const digest = (data: unknown) => sha256(canonicalJson(data));

export function sealReport(
  payload: CalculationResult &
    Pick<Report, 'transferMatches' | 'reconciliation' | 'unreportedSalesWorksheet'>,
  inputs: Inputs,
): Report {
  const { serialized, provenance } = fingerprintReport(payload, inputs, sha256);
  const data = JSON.parse(serialized) as Omit<Report, 'provenance'>;
  return { ...data, provenance };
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
