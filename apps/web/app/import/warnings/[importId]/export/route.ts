import { warningCodes } from '@svdt/importers';
import { ApiError } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ importId: string }> }) {
  const { importId } = await params;
  const query = new URL(request.url).searchParams;
  const code = warningCodes.find((value) => value === query.get('code'));
  const headers = { 'Cache-Control': 'private, no-store' };
  if (query.size !== (code ? 1 : 0) || !/^[A-Za-z0-9-]+$/.test(importId))
    return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const backend = getBackend();
    const file = await backend.exportImportWarnings(session.userId, importId, code);
    return new Response(file.body, {
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="svdt-${backend.mode === 'demo' ? 'demo-' : ''}import-warnings-${code ?? 'all'}.csv"`,
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof TypeError)) throw error;
    return new Response(
      session.lang === 'ja'
        ? '注意事項をダウンロードできませんでした。'
        : 'Unable to download import warnings.',
      { status: error instanceof ApiError ? error.status : 503, headers },
    );
  }
}
