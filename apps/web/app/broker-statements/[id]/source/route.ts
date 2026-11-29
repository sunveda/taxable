import { hash } from 'node:crypto';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    return new Response(null, { status: 400, headers });
  }
  const session = await getSession();
  try {
    const backend = getBackend();
    const file = await backend.getStatementSource(session.userId, id);
    const bytes = await file.arrayBuffer();
    const sha256 = hash('sha256', new Uint8Array(bytes));
    if (sha256 !== file.headers.get('X-Content-SHA256')) {
      return new Response(
        session.lang === 'ja'
          ? 'ファイルのチェックサムが明細と一致しません。'
          : 'The file checksum does not match the saved statement.',
        { status: 502, headers },
      );
    }
    return new Response(bytes, {
      headers: {
        ...headers,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${backend.mode === 'demo' ? 'demo-' : ''}broker-statement-${id}.csv"`,
        'X-Content-SHA256': sha256,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    return new Response(
      session.lang === 'ja'
        ? '明細CSVを取得できませんでした。'
        : 'Unable to download the statement CSV.',
      { status: error instanceof ApiError ? error.status : 502, headers },
    );
  }
}
