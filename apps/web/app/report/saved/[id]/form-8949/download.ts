import { getSession } from '../../../../../lib/session';
import { verifiedPrintReport } from '../verified-print-report';
import { scheduleReview } from '../schedule-d-print/review';
import { scheduleTotals } from '../schedule-d/totals';
import { renderSchedule } from '../schedule-d/pdf';
import { formPlan } from './plan';
import { renderDraft } from './pdf';

export async function downloadDraft(
  request: Request,
  params: Promise<{ id: string }>,
  kind: 'form-8949' | 'schedule-d',
) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
  if (new URL(request.url).search) return new Response(null, { status: 400, headers });
  const { id } = await params;
  const { userId, lang } = await getSession();
  const error = (status: number) =>
    new Response(
      lang === 'ja' ? '確認用 PDF を作成できませんでした。' : 'Could not prepare the draft PDF.',
      { status, headers },
    );
  const report = await verifiedPrintReport(userId, id);
  if (!report) return error(404);
  try {
    const review = scheduleReview(report);
    const plan = review && formPlan(report, review);
    if (!plan || 'reason' in plan) return error(422);
    let content: Uint8Array;
    if (kind === 'schedule-d') {
      const rows = scheduleTotals(plan.pages);
      if (!rows) return error(422);
      content = await renderSchedule(rows);
    } else content = await renderDraft(plan.pages);
    return new Response(new Uint8Array(content), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="svdt-2025-' + kind + '-DRAFT.pdf"',
      },
    });
  } catch {
    return error(500);
  }
}
