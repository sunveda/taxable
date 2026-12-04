import { savedReportFilename } from '../download-filenames';
import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!snapshotIdPattern.test(id)) return new Response(null, { status: 400, headers });
  const session = await getSession();
  try {
    const report = await getBackend().downloadSavedCalculation(session.userId, id);
    return new Response(report.body, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${savedReportFilename(id)}"`,
      },
    });
  } catch (error) {
    return new Response(null, { status: error instanceof ApiError ? error.status : 502, headers });
  }
}
