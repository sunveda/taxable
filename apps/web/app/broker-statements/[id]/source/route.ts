import { hash } from 'node:crypto';
import { statementFileStem, statementIdPattern } from '../../../../lib/broker-statements';
import { ApiError, snapshotIdPattern } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  const checksums = new URL(request.url).searchParams.getAll('sha256');
  if (
    !statementIdPattern.test(id) ||
    checksums.length > 1 ||
    (checksums[0] !== undefined && !snapshotIdPattern.test(checksums[0]))
  ) {
    return new Response(null, { status: 400, headers });
  }
  const session = await getSession();
  try {
    const backend = getBackend();
    const file = await backend.getStatementSource(session.userId, id);
    const bytes = await file.arrayBuffer();
    const sha256 = hash('sha256', new Uint8Array(bytes));
    if (
      sha256 !== file.headers.get('X-Content-SHA256') ||
      (checksums[0] !== undefined && checksums[0] !== sha256)
    ) {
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
        'Content-Disposition': `attachment; filename="${statementFileStem(id, backend.mode === 'demo')}.csv"`,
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
