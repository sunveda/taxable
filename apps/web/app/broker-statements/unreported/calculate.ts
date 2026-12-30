import { ApiError, type Calculation } from '../../../lib/api-types';
import { calculateForSession } from '../../../lib/calculation-inputs';
import { getBackend } from '../../../lib/backend';
import {
  statementAccount,
  type UnreportedRequest,
  type UnreportedWorksheet,
} from '../../../lib/broker-statements';
import type { Session } from '../../../lib/session';
import { worksheetCopy } from './copy';

export type WorksheetReport = Calculation & { unreportedSalesWorksheet: UnreportedWorksheet };
export type WorksheetResult = { report: WorksheetReport } | { error: string; interrupted?: true };

export async function calculateWorksheet(
  session: Session,
  request: UnreportedRequest,
): Promise<WorksheetResult> {
  const tr = worksheetCopy(session.lang);
  if (!statementAccount.test(request.accountName)) return { error: tr.invalid };
  try {
    const backend = getBackend();
    if (backend.mode === 'demo') return { error: tr.demo };
    const report = await calculateForSession(backend, session, {
      jurisdiction: 'us',
      taxYear: 2025,
      methods: { default: session.jurisdiction === 'us' ? session.method : 'FIFO' },
      ...(session.jurisdiction === 'us' && session.timeZone ? { timeZone: session.timeZone } : {}),
      unreportedSales: request,
    });
    const worksheet = report.unreportedSalesWorksheet;
    if (
      !worksheet ||
      worksheet.accountName !== request.accountName ||
      report.taxYear !== 2025 ||
      report.rulePack.id !== 'us' ||
      report.reportingCurrency !== 'USD'
    )
      return { error: tr.unavailable };
    return { report: { ...report, unreportedSalesWorksheet: worksheet } };
  } catch (err) {
    // A transient transport error permits another manual review. Never reuse
    // confirmations after a stale key, a rejected request or a mismatched report.
    if (
      request.confirmed?.length &&
      ((err instanceof ApiError && [408, 429, 500, 502, 503, 504].includes(err.status)) ||
        (err instanceof TypeError && err.cause instanceof Error))
    ) {
      return { error: tr.interrupted, interrupted: true };
    }
    return {
      error:
        err instanceof ApiError && err.status === 422 && err.message.trim()
          ? err.message
          : tr.unavailable,
    };
  }
}
