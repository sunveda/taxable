import {
  ApiError,
  snapshotIdPattern,
  type SavedReportComparison,
} from '../../../../../../lib/api-types';
import { getBackend } from '../../../../../../lib/backend';
import { getSession } from '../../../../../../lib/session';
import { t } from '../../../../../../lib/i18n';
import { copy } from '../../../../identify/copy';
import { comparisonAttachment } from '../../../comparison-attachment';
import { matchesPreview, previewInputs } from '../review';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const query = new URL(request.url).searchParams;
  const after = query.get('after');
  const replay = query.get('lots') === 'saved';
  const session = await getSession();
  const messages = t(session.lang).report;
  const headers = { 'Cache-Control': 'private, no-store' };
  const fail = (message: string, status: number) => new Response(message, { status, headers });
  if (
    !snapshotIdPattern.test(id) ||
    !after ||
    !snapshotIdPattern.test(after) ||
    query.size !== (replay ? 2 : 1)
  )
    return fail(messages.previewError, 400);

  try {
    const backend = getBackend();
    if (backend.mode !== 'api') return fail(messages.archiveDemo, 404);
    const inputs = await previewInputs(backend, session, id, replay);
    if (!inputs) return fail(copy(session.lang).replayError, 409);
    const result = await backend.downloadPreview(session.userId, id, after, inputs);
    const attachment = comparisonAttachment(
      result,
      `attachment; filename="svdt-preview-${id}-${after}.json"`,
      messages.previewDownloadUnsupported,
    );
    if (!attachment.ok) return attachment;

    // Validate the full comparison before sending the attachment, preserving the API bytes.
    const bytes = await attachment.arrayBuffer();
    const comparison: SavedReportComparison = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    );
    if (
      !matchesPreview(comparison, id, after, inputs.specificIdentifications?.length) ||
      comparison.nextOffset !== null ||
      !Array.isArray(comparison.changes) ||
      comparison.changes.length !== comparison.totalChanges
    )
      return fail(messages.previewDownloadUnsupported, 502);
    return new Response(bytes, { headers: attachment.headers });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'report_changed')
      return fail(messages.previewStale, 409);
    if (error instanceof ApiError && error.code === 'preview_scope')
      return fail(messages.previewScope, 422);
    return fail(messages.previewError, error instanceof ApiError ? error.status : 502);
  }
}
