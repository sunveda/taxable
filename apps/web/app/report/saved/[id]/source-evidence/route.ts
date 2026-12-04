import { sourceEvidenceDocument } from './document';
import { sourceEvidenceFilename } from '../download-filenames';
import { selectFigure } from '@svdt/tax-engine/figure-path';
import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { t } from '../../../../../lib/i18n';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: reportId } = await params;
  const query = new URL(request.url).searchParams;
  const events = query.getAll('eventId');
  const paths = query.getAll('path');
  const path = paths[0];
  const versions = query.getAll('version');
  const version = versions[0] ?? '1';
  const headers = { 'Cache-Control': 'private, no-store' };
  const eventId = events[0];
  if (
    versions.length > 1 ||
    (version !== '1' && version !== '2') ||
    !snapshotIdPattern.test(reportId) ||
    events.length !== 1 ||
    !eventId ||
    paths.length > 1 ||
    (path !== undefined && (path.length > 160 || !selectFigure(path)))
  )
    return new Response(null, { status: 400, headers });

  const session = await getSession();
  const unavailable = t(session.lang).report.sourceError;
  try {
    const backend = getBackend();
    let explanation;
    if (path !== undefined) {
      explanation = await backend.explainFigure(session.userId, reportId, path);
      if (explanation.reportId !== reportId || explanation.path !== path)
        return new Response(unavailable, { status: 502, headers });
      if (
        !explanation.sourceTransactions.some(
          (source) => source.eventId === eventId && source.archivedSourceHref,
        )
      )
        return new Response(unavailable, { status: 404, headers });
    }
    const source = await backend.savedSource(session.userId, reportId, eventId);
    if (source.eventId !== eventId) return new Response(unavailable, { status: 502, headers });
    return Response.json(sourceEvidenceDocument(reportId, source, explanation, version), {
      headers: {
        ...headers,
        'Content-Disposition': `attachment; filename="${sourceEvidenceFilename(reportId, eventId, explanation?.path, version)}"`,
      },
    });
  } catch (error) {
    return new Response(unavailable, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
