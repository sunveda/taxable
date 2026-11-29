import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import {
  compareVerifiedReports,
  readReportEnvelope,
  ReportVerificationError,
  verifyReportHashes,
  type VerifiedReport,
  type ReportChange,
} from '@svdt/tax-engine/report-review';

export type ReviewError = ReportVerificationError['code'] | 'json' | 'read' | 'crypto' | 'failed';
export type InputName = keyof VerifiedReport['provenance']['inputs'];
export type Filter = 'all' | 'summary';
export const pageSize = 50;

export type WorkerRequest =
  | { type: 'review'; first: File; firstId: string; second: File | null; secondId: string }
  | { type: 'page'; filter: Filter; page: number }
  | { type: 'export' };

export type WorkerReply =
  | { type: 'verified'; before: string }
  | {
      type: 'compared';
      before: string;
      after: string;
      changedInputs: InputName[];
      count: number;
      summaryCount: number;
    }
  | {
      type: 'page';
      rows: { path: string; change: ReportChange['change']; before?: string; after?: string }[];
      filter: Filter;
      page: number;
    }
  | { type: 'export'; blob: Blob }
  | { type: 'error'; file: 'first' | 'second' | null; code: ReviewError };

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function verifyLocalFile(file: File, expectedId: string): Promise<VerifiedReport> {
  const envelope = readReportEnvelope(
    JSON.parse(await file.text()),
    expectedId.trim() || undefined,
  );
  const manifest = await digest(envelope.manifest);
  const output = await digest(envelope.payload);
  return verifyReportHashes(envelope, manifest, output);
}

export function fileError(error: unknown): ReviewError {
  if (error instanceof ReportVerificationError) return error.code;
  if (error instanceof SyntaxError) return 'json';
  if (error instanceof DOMException && error.name === 'NotReadableError') return 'read';
  return 'failed';
}

export { compareVerifiedReports };
