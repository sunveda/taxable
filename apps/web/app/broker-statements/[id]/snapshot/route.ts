import { ApiError, snapshotIdPattern } from '../../../../lib/api-types';
import { verifyStatementSource } from '../../../../lib/verify-statement-source';
import { getBackend } from '../../../../lib/backend';
import {
  matchesStatementId,
  statementFileStem,
  statementIdPattern,
} from '../../../../lib/broker-statements';
import { getSession } from '../../../../lib/session';
import { brokerCopy } from '../../copy';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const checksums = new URL(request.url).searchParams.getAll('sha256');
  const headers = { 'Cache-Control': 'private, no-store' };
  if (
    !statementIdPattern.test(id) ||
    checksums.length !== 1 ||
    !snapshotIdPattern.test(checksums[0]!)
  )
    return new Response(null, { status: 400, headers });

  const session = await getSession();
  const message = brokerCopy(session.lang).snapshotUnavailable;
  try {
    const backend = getBackend();
    const statement = await backend.getStatement(session.userId, id);
    if (
      !matchesStatementId(statement, id) ||
      statement.sha256 !== checksums[0] ||
      !Array.isArray(statement.lines) ||
      statement.lines.length !== statement.lineCount
    )
      return new Response(message, { status: 502, headers });
    await verifyStatementSource(backend, session.userId, statement);
    return Response.json(statement, {
      headers: {
        ...headers,
        'Content-Disposition': `attachment; filename="${statementFileStem(id, backend.mode === 'demo')}.json"`,
      },
    });
  } catch (error) {
    return new Response(message, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
