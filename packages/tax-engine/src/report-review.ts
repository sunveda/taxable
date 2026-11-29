import { z } from 'zod';
import type { CalculationProvenance } from './report-provenance';

const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const savedReportProvenance = z.strictObject({
  format: z.literal('svdt-calculation-v1'),
  inputs: z.strictObject({
    ledger: hash,
    overrides: hash,
    prices: hash,
    openingPositions: hash,
    settings: hash,
    brokerEvidence: hash,
  }),
  outputHash: hash,
  reportId: hash,
});

const verificationErrors = {
  object: 'Expected a saved calculation JSON object.',
  manifest: 'Missing or unsupported calculation provenance.',
  expected: 'The report ID differs from the expected ID.',
  fingerprint: 'The provenance does not match the report ID.',
  output: 'The saved calculation does not match its output hash.',
};
export class ReportVerificationError extends Error {
  constructor(readonly code: keyof typeof verificationErrors) {
    super(verificationErrors[code]);
  }
}
export interface VerifiedReport {
  payload: Record<string, unknown>;
  provenance: CalculationProvenance;
}

export function readReportEnvelope(value: unknown, expectedId?: string) {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new ReportVerificationError('object');
  const { provenance: raw, ...payload } = value as Record<string, unknown>;
  const parsed = savedReportProvenance.safeParse(raw);
  if (!parsed.success) throw new ReportVerificationError('manifest');
  const { reportId, ...manifest } = parsed.data;
  if (expectedId !== undefined && expectedId !== reportId)
    throw new ReportVerificationError('expected');
  return { manifest, provenance: parsed.data, payload };
}

export function verifyReportHashes(
  envelope: ReturnType<typeof readReportEnvelope>,
  manifestHash: string,
  outputHash: string,
): VerifiedReport {
  if (manifestHash !== envelope.provenance.reportId)
    throw new ReportVerificationError('fingerprint');
  if (outputHash !== envelope.provenance.outputHash) throw new ReportVerificationError('output');
  return { payload: envelope.payload, provenance: envelope.provenance };
}

export type ReportChange =
  | { path: string; change: 'added'; after: unknown }
  | { path: string; change: 'removed'; before: unknown }
  | { path: string; change: 'modified'; before: unknown; after: unknown };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Paths follow JSON Pointer escaping, including when an asset or account contains a slash. */
function compareValues(before: unknown, after: unknown, path: string, changes: ReportChange[]) {
  if (before === after) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const item = path + '/' + i;
      if (i >= before.length) changes.push({ path: item, change: 'added', after: after[i] });
      else if (i >= after.length)
        changes.push({ path: item, change: 'removed', before: before[i] });
      else compareValues(before[i], after[i], item, changes);
    }
  } else if (object(before) && object(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      const item = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
      if (!Object.hasOwn(before, key))
        changes.push({ path: item, change: 'added', after: after[key] });
      else if (!Object.hasOwn(after, key))
        changes.push({ path: item, change: 'removed', before: before[key] });
      else compareValues(before[key], after[key], item, changes);
    }
  } else {
    changes.push({ path, change: 'modified', before, after });
  }
}

export function compareVerifiedReports(previous: VerifiedReport, current: VerifiedReport) {
  const keys = Object.keys(
    previous.provenance.inputs,
  ) as (keyof typeof previous.provenance.inputs)[];
  const changes: ReportChange[] = [];
  if (previous.provenance.outputHash !== current.provenance.outputHash)
    compareValues(previous.payload, current.payload, '', changes);
  return {
    before: previous.provenance.reportId,
    after: current.provenance.reportId,
    changedInputs: keys.filter(
      (key) => previous.provenance.inputs[key] !== current.provenance.inputs[key],
    ),
    changes,
  };
}
