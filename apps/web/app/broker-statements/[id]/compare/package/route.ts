import { strToU8, zip } from 'fflate';
import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { statementIdPattern } from '../../../../../lib/broker-statements';
import {
  comparisonFileStem,
  sameStatementScope,
  verifiedComparison,
} from '../../../../../lib/statement-comparison';
import { getSession } from '../../../../../lib/session';
import { brokerCopy } from '../../../copy';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const [other, ...extraIds] = query.getAll('other');
  const [expected, ...extraHashes] = query.getAll('sha256');
  const headers = { 'Cache-Control': 'private, no-store' };
  if (
    !statementIdPattern.test(id) ||
    !other ||
    !statementIdPattern.test(other) ||
    id.toLowerCase() === other.toLowerCase() ||
    extraIds.length ||
    !expected ||
    !snapshotIdPattern.test(expected) ||
    extraHashes.length
  ) {
    return new Response(null, { status: 400, headers });
  }
  const session = await getSession();
  const fail = (status: number) =>
    new Response(brokerCopy(session.lang).packageUnavailable, { status, headers });
  try {
    const backend = getBackend();
    const [baseline, selected] = await Promise.all([
      backend.getStatement(session.userId, id),
      backend.getStatement(session.userId, other),
    ]);
    if (!sameStatementScope(baseline, id, selected, other)) return fail(404);
    const { left, right, json, sha256 } = await verifiedComparison(
      backend,
      session.userId,
      baseline,
      selected,
    );
    if (sha256 !== expected) return fail(409);
    const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      zip(
        { 'baseline.csv': left, 'comparison.csv': right, 'comparison.json': strToU8(json) },
        { level: 1 },
        (error, result) => (error ? reject(error) : resolve(result)),
      );
    });
    return new Response(bytes, {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${comparisonFileStem(sha256, backend.mode === 'demo')}.zip"`,
      },
    });
  } catch (error) {
    return fail(error instanceof ApiError ? error.status : 502);
  }
}
