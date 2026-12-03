import { ApiError, snapshotIdPattern } from '../../../../../../lib/api-types';
import { getBackend } from '../../../../../../lib/backend';
import { selectedInputs } from '../../../../../../lib/calculation-inputs';
import { workspaceReportRequest } from '../../../../../../lib/data';
import { getSession } from '../../../../../../lib/session';
import { t } from '../../../../../../lib/i18n';
import { comparisonAttachment } from '../../../comparison-attachment';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const after = new URL(request.url).searchParams.get('after');
  const session = await getSession();
  const messages = t(session.lang).report;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!snapshotIdPattern.test(id) || !after || !snapshotIdPattern.test(after))
    return new Response(messages.previewError, { status: 400, headers });
  try {
    const backend = getBackend();
    const inputs = selectedInputs(session, workspaceReportRequest(session), backend.mode);
    const result = await backend.downloadPreview(session.userId, id, after, inputs);
    return comparisonAttachment(
      result,
      `attachment; filename="svdt-preview-${id}-${after}.json"`,
      messages.previewDownloadUnsupported,
    );
  } catch (error) {
    let message: string = messages.previewError;
    if (error instanceof ApiError && error.code === 'report_changed')
      message = messages.previewStale;
    if (error instanceof ApiError && error.code === 'preview_scope')
      message = messages.previewScope;
    return new Response(message, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
