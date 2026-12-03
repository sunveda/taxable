import Link from 'next/link';
import {
  ApiError,
  snapshotIdPattern,
  type SavedReportComparison,
} from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { selectedInputs } from '../../../../../lib/calculation-inputs';
import { workspaceReportRequest } from '../../../../../lib/data';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { SubmitButton } from '../../../../submit-button';
import { saveReport } from '../../actions';
import { ComparisonChanges } from '../../comparison-changes';

export default async function PreviewReport({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ offset?: string; after?: string }>;
}) {
  const { id } = await params;
  const { offset = '0', after } = await searchParams;
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  const pathname = '/report/saved/' + id + '/preview';
  let result: SavedReportComparison | undefined;
  let error = backend.mode === 'demo' ? tr.archiveDemo : tr.previewError;
  if (
    backend.mode === 'api' &&
    snapshotIdPattern.test(id) &&
    typeof offset === 'string' &&
    /^(0|[1-9][0-9]{0,9})$/.test(offset) &&
    (after === undefined || (typeof after === 'string' && snapshotIdPattern.test(after))) &&
    (offset === '0' || after)
  ) {
    try {
      const inputs = selectedInputs(session, workspaceReportRequest(session), backend.mode);
      result = await backend.previewReport(session.userId, id, inputs, offset, after);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'report_changed') error = tr.previewStale;
      if (cause instanceof ApiError && cause.code === 'preview_scope') error = tr.previewScope;
    }
  }
  return (
    <>
      <h1>{tr.previewTitle}</h1>
      <p>
        <Link href="/report/saved">{tr.history}</Link>
      </p>
      {result ? (
        <>
          <dl className="report-download">
            <dt>{tr.beforeReport}</dt>
            <dd>
              <a href={'/report/saved/' + id + '/download'}>
                <code>{id}</code>
              </a>
            </dd>
            <dt>
              {tr.previewAfter} · {session.jurisdiction.toUpperCase()} {session.taxYear}
            </dt>
            <dd>
              <code>{result.after}</code>
            </dd>
          </dl>
          <p>
            <a href={pathname + '/download?' + new URLSearchParams({ after: result.after })}>
              {tr.downloadPreview}
            </a>
          </p>
          <ComparisonChanges
            savedAfter={false}
            result={result}
            lang={session.lang}
            pathname={pathname}
            query={{ after: result.after }}
            offset={offset}
          />
          {result.after !== result.before && (
            <form action={saveReport}>
              <input type="hidden" name="reportId" value={result.after} />
              <SubmitButton secondary>{tr.archive}</SubmitButton>
            </form>
          )}
        </>
      ) : (
        <>
          <p role="alert">{error}</p>
          {after && (
            <Link prefetch={false} href={pathname}>
              {tr.restartPreview}
            </Link>
          )}
          {error === tr.previewScope && (
            <Link href="/settings">{t(session.lang).nav.settings}</Link>
          )}
        </>
      )}
    </>
  );
}
