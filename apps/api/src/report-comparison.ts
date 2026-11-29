import { compareVerifiedReports } from '@svdt/tax-engine/report-review';
import { verifyReport } from './report-provenance';

export function compareReports(before: unknown, after: unknown) {
  return compareVerifiedReports(verifyReport(before), verifyReport(after));
}
