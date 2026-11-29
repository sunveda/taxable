import { readReportEnvelope, verifyReportHashes } from '@svdt/tax-engine/report-review';
import { hash } from 'node:crypto';
import { canonicalJson, fingerprintReport } from '@svdt/tax-engine/report-provenance';
import type { CalculationResult } from '@svdt/tax-engine';
import type { z } from '@hono/zod-openapi';
import type { ReportProvenance, CalculationSchema } from './schemas';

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
export function verifyReport(value: unknown, expectedId?: string) {
  const envelope = readReportEnvelope(value, expectedId);
  return verifyReportHashes(envelope, digest(envelope.manifest), digest(envelope.payload));
}
