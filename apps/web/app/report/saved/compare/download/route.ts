import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { t } from '../../../../../lib/i18n';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const before = params.get('before');
  const after = params.get('after');
  const headers = { 'Cache-Control': 'private, no-store' };
  const session = await getSession();
  const messages = t(session.lang).report;
  if (!before || !after || !snapshotIdPattern.test(before) || !snapshotIdPattern.test(after))
    return new Response(messages.comparisonDownloadError, { status: 400, headers });

  try {
    const result = await getBackend().downloadSavedComparison(session.userId, before, after);
    const attachment = `attachment; filename="svdt-comparison-${before}-${after}.json"`;
    // Older APIs ignore download=1 and return only the first page.
    if (result.headers.get('Content-Disposition') !== attachment) {
      // A cloned fetch body can keep cancellation pending on the runtime's other reader.
      void result.body?.cancel().catch(() => {});
      return new Response(messages.comparisonDownloadUnsupported, { status: 502, headers });
    }
    return new Response(result.body, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Disposition': attachment,
      },
    });
  } catch (error) {
    return new Response(messages.comparisonDownloadError, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
