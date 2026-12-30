import { getSession } from '../../../../../lib/session';
import { verifiedPrintReport } from '../verified-print-report';
import { scheduleReview } from '../schedule-d-print/review';
import { formPlan } from './plan';
import { renderDraft } from './pdf';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
    const content = await renderDraft(plan.pages);
    return new Response(new Uint8Array(content), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="svdt-2025-form-8949-DRAFT.pdf"',
      },
    });
  } catch {
    return error(500);
  }
}
