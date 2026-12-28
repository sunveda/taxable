import { ApiError } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ importId: string }> }) {
  const { importId } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (new URL(request.url).searchParams.size || !/^[A-Za-z0-9-]+$/.test(importId))
    return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const backend = getBackend();
    const file = await backend.exportImportConflicts(session.userId, importId);
    return new Response(file.body, {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="svdt-${backend.mode === 'demo' ? 'demo-' : ''}import-conflicts.csv"`,
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof TypeError)) throw error;
    return new Response(
      session.lang === 'ja'
        ? 'IDの重複箇所をダウンロードできませんでした。'
        : 'Unable to download import conflicts.',
      { status: error instanceof ApiError ? error.status : 503, headers },
    );
  }
}
