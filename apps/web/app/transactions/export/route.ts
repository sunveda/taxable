import { ApiError } from '../../../lib/api-types';
import { getBackend } from '../../../lib/backend';
import { getSession } from '../../../lib/session';

export async function GET(request: Request) {
  const format = new URL(request.url).searchParams.get('format') ?? 'json';
  const headers = { 'Cache-Control': 'private, no-store' };
  if (format !== 'json' && format !== 'csv') return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const backend = getBackend();
    const file = await backend.exportLedger(session.userId, format);
    return new Response(file.body, {
      headers: {
        ...headers,
        'Content-Type': format === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="svdt-${backend.mode === 'demo' ? 'demo-' : ''}ledger.${format}"`,
      },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return new Response(
      session.lang === 'ja' ? '取引履歴を取得できませんでした。' : 'Unable to download the ledger.',
      { status: error.status, headers },
    );
  }
}
