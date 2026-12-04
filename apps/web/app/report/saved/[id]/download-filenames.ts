import { createHash } from 'node:crypto';

export function savedReportFilename(reportId: string) {
  return `svdt-${reportId}.json`;
}

export function sourceEvidenceFilename(
  reportId: string,
  eventId: string,
  path?: string,
  version: '1' | '2' = '1',
) {
  const selection = path === undefined ? eventId : JSON.stringify([eventId, path]);
  const selectionHash = createHash('sha256').update(selection).digest('hex').slice(0, 12);
  return `svdt-source-${reportId.slice(0, 12)}-${selectionHash}${version === '2' ? '-v2' : ''}.json`;
}
