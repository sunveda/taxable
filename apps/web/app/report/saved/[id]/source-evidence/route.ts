import { createHash } from 'node:crypto';
import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { t } from '../../../../../lib/i18n';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: reportId } = await params;
  const events = new URL(request.url).searchParams.getAll('eventId');
  const headers = { 'Cache-Control': 'private, no-store' };
  const eventId = events[0];
  if (!snapshotIdPattern.test(reportId) || events.length !== 1 || !eventId)
    return new Response(null, { status: 400, headers });

  const session = await getSession();
  const unavailable = t(session.lang).report.sourceError;
  try {
    const source = await getBackend().savedSource(session.userId, reportId, eventId);
    if (source.eventId !== eventId) return new Response(unavailable, { status: 502, headers });
    const eventHash = createHash('sha256').update(eventId).digest('hex').slice(0, 12);
    return Response.json(
      { ...source, reportId },
      {
        headers: {
          ...headers,
          'Content-Disposition': `attachment; filename="svdt-source-${reportId.slice(0, 12)}-${eventHash}.json"`,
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
