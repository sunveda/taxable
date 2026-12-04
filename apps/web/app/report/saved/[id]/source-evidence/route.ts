import { createHash } from 'node:crypto';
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
  const headers = { 'Cache-Control': 'private, no-store' };
  const eventId = events[0];
  if (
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
    let figure;
    if (path !== undefined) {
      const explanation = await backend.explainFigure(session.userId, reportId, path);
      if (explanation.reportId !== reportId || explanation.path !== path)
        return new Response(unavailable, { status: 502, headers });
      if (
        !explanation.sourceTransactions.some(
          (source) => source.eventId === eventId && source.archivedSourceHref,
        )
      )
        return new Response(unavailable, { status: 404, headers });
      const { value, unit, rulePack, rules } = explanation;
      figure = {
        path,
        value,
        unit,
        rulePack,
        rules,
        sourceTransactions: explanation.sourceTransactions.map(
          ({ eventId, archivedSourceHref }) => ({
            eventId,
            hasArchivedRows: Boolean(archivedSourceHref),
          }),
        ),
      };
    }
    const source = await backend.savedSource(session.userId, reportId, eventId);
    if (source.eventId !== eventId) return new Response(unavailable, { status: 502, headers });
    const selection = figure ? JSON.stringify([eventId, figure.path]) : eventId;
    const selectionHash = createHash('sha256').update(selection).digest('hex').slice(0, 12);
    return Response.json(
      { ...source, reportId, figure },
      {
        headers: {
          ...headers,
          'Content-Disposition': `attachment; filename="svdt-source-${reportId.slice(0, 12)}-${selectionHash}.json"`,
        },
      },
    );
  } catch (error) {
    return new Response(unavailable, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
