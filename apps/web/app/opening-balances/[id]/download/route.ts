import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';
import { balanceIdPattern } from '../../../../lib/opening-balances';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!balanceIdPattern.test(id)) return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const { currency, positions } = await getBackend().getOpening(session.userId, id);
    return Response.json(
      { currency, positions },
      {
        headers: {
          ...headers,
          'Content-Disposition': 'attachment; filename="opening-' + id + '.json"',
        },
      },
    );
  } catch (err) {
    return new Response(null, { status: err instanceof ApiError ? err.status : 502, headers });
  }
}
