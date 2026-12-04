import { savedReportFilename } from '../download-filenames';
import { ApiError, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { t } from '../../../../../lib/i18n';
import { getSession } from '../../../../../lib/session';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'Cache-Control': 'private, no-store' };
  const verification = new URL(request.url).searchParams.getAll('verify');
  if (
    !snapshotIdPattern.test(id) ||
    verification.length > 1 ||
    (verification.length === 1 && verification[0] !== '1')
  )
    return new Response(null, { status: 400, headers });
  const verify = verification.length === 1;
  const session = await getSession();
  try {
    const report = await getBackend().downloadSavedCalculation(session.userId, id, verify);
    return new Response(report.body, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${savedReportFilename(id)}"`,
      },
    });
  } catch (error) {
    const verificationFailed =
      verify &&
      error instanceof ApiError &&
      (error.code === 'invalid_saved_calculation' || error.code === 'verification_unconfirmed');
    return new Response(
      verificationFailed ? t(session.lang).report.savedDownloadVerificationError : null,
      {
        status: error instanceof ApiError ? error.status : 502,
        headers,
      },
    );
  }
}
