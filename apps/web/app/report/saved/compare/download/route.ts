import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const before = params.get('before');
  const after = params.get('after');
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!before || !after || !snapshotIdPattern.test(before) || !snapshotIdPattern.test(after))
    return new Response(null, { status: 400, headers });

  const session = await getSession();
  try {
    const result = await getBackend().downloadSavedComparison(session.userId, before, after);
    const attachment = `attachment; filename="svdt-comparison-${before}-${after}.json"`;
    // Older APIs ignore download=1 and return only the first page.
    if (result.headers.get('Content-Disposition') !== attachment) {
      await result.body?.cancel();
      return new Response(null, { status: 502, headers });
    }
    return new Response(result.body, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Disposition': attachment,
      },
    });
  } catch (error) {
    return new Response(null, { status: error instanceof ApiError ? error.status : 502, headers });
  }
}
