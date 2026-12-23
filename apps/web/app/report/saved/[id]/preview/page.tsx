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
import { saveReport, saveReplayedReport } from '../../actions';
import { copy } from '../../../identify/copy';
import { sameYearChoices } from '../../../identify/prior';
import { ComparisonChanges } from '../../comparison-changes';

export default async function PreviewReport({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ offset?: string; after?: string; lots?: string | string[] }>;
}) {
  const { id } = await params;
  const { offset = '0', after, lots } = await searchParams;
  const replay = lots === 'saved';
  const session = await getSession();
  const tr = t(session.lang).report;
  const labels = copy(session.lang);
  const backend = getBackend();
  const pathname = '/report/saved/' + id + '/preview';
  let result: SavedReportComparison | undefined;
  const replayPath = pathname + '?lots=saved';
  let error =
    backend.mode === 'demo' ? tr.archiveDemo : replay ? labels.replayError : tr.previewError;
  if (
    backend.mode === 'api' &&
    (lots === undefined || replay) &&
    snapshotIdPattern.test(id) &&
    typeof offset === 'string' &&
    /^(0|[1-9][0-9]{0,9})$/.test(offset) &&
    (after === undefined || (typeof after === 'string' && snapshotIdPattern.test(after))) &&
    (offset === '0' || after)
  ) {
    try {
      const choices = replay ? await sameYearChoices(backend, session, id) : null;
      if (!replay || choices) {
        const inputs = selectedInputs(
          session,
          {
            ...workspaceReportRequest(session),
            ...(choices ? { specificIdentifications: choices } : {}),
          },
          backend.mode,
        );
        const preview = await backend.previewReport(session.userId, id, inputs, offset, after);
        const confirmed = preview.lotSelections;
        if (
          preview.before === id &&
          snapshotIdPattern.test(preview.after) &&
          (!after || preview.after === after) &&
          (!choices ||
            (confirmed?.unchanged === true &&
              confirmed.before === choices.length &&
              confirmed.after === choices.length))
        )
          result = preview;
      }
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
          {replay ? (
            <p className="notice">
              {labels.replayInfo}{' '}
              <Link prefetch={false} href={pathname}>
                {labels.standard}
              </Link>
            </p>
          ) : (
            !!result.lotSelections?.before && (
              <p className="notice warn">
                {labels.exclusion}{' '}
                <Link prefetch={false} href={replayPath}>
                  {labels.replay}
                </Link>
              </p>
            )
          )}
          <ComparisonChanges
            savedAfter={false}
            result={result}
            lang={session.lang}
            pathname={pathname}
            query={replay ? { after: result.after, lots: 'saved' } : { after: result.after }}
            offset={offset}
          />
          {!backend.readOnly && result.after !== result.before && (
            <form action={replay ? saveReplayedReport : saveReport}>
              {replay && <input type="hidden" name="source" value={id} />}
              <input type="hidden" name="reportId" value={result.after} />
              <SubmitButton secondary>{tr.archive}</SubmitButton>
            </form>
          )}
        </>
      ) : (
        <>
          <p role="alert">{error}</p>
          {after && (lots === undefined || replay) && (
            <Link prefetch={false} href={replay ? replayPath : pathname}>
              {tr.restartPreview}
            </Link>
          )}
          {(error === tr.previewScope || error === labels.replayError) && (
            <Link href="/settings">{t(session.lang).nav.settings}</Link>
          )}
        </>
      )}
    </>
  );
}
