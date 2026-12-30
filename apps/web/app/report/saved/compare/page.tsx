import { ComparisonReports, ComparisonChanges, comparisonOffset } from '../comparison-changes';
import Link from 'next/link';
import { savedReportFilename } from '../[id]/download-filenames';
import { snapshotIdPattern } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';
import { t } from '../../../../lib/i18n';

export default async function CompareReports({
  searchParams,
}: {
  searchParams: Promise<{
    issues?: string | string[];
    outcomes?: string | string[];
    before?: string;
    after?: string;
    offset?: string | string[];
    change?: string | string[];
  }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  const { before, after, issues, outcomes, offset: rawOffset, change } = await searchParams;
  const offset = comparisonOffset(rawOffset, change);
  const valid =
    typeof before === 'string' &&
    snapshotIdPattern.test(before) &&
    typeof after === 'string' &&
    snapshotIdPattern.test(after) &&
    offset !== undefined;
  const response =
    valid && backend.mode === 'api'
      ? await backend.compareSavedReports(session.userId, before, after, offset).catch(() => null)
      : null;
  const result =
    response && response.before === before && response.after === after ? response : null;
  const pathname = '/report/saved/compare';
  return (
    <>
      <h1>{tr.compareTitle}</h1>
      <p>
        <Link prefetch={false} href="/report/saved">
          {tr.history}
        </Link>
      </p>
      {!result ? (
        <p role="alert">{backend.mode === 'demo' ? tr.archiveDemo : tr.comparisonError}</p>
      ) : (
        <>
          <ComparisonReports
            workspace={{
              jurisdiction: session.jurisdiction,
              taxYear: session.taxYear,
              timeZone: session.timeZone,
            }}
            offset={offset!}
            expandIssues={issues === 'open'}
            result={result}
            lang={session.lang}
            savedAfter
          />
          <Link
            prefetch={false}
            href={{ pathname, query: { before: result.after, after: result.before, offset } }}
          >
            {tr.swap}
          </Link>
          <p>
            <a
              href={
                pathname +
                '/download?' +
                new URLSearchParams({ before: result.before, after: result.after })
              }
            >
              {tr.downloadComparison}
            </a>
          </p>
          <details>
            <summary>{tr.verifyComparison}</summary>
            <p>{tr.verifyComparisonFiles}</p>
            <pre className="verification-commands">
              <code>
                {[
                  'files="$HOME/Downloads"',
                  `before="$files/${savedReportFilename(result.before)}"`,
                  `after="$files/${savedReportFilename(result.after)}"`,
                  `changes="$files/svdt-comparison-${result.before}-${result.after}.json"`,
                  `pnpm --filter @svdt/api --silent report check-report-comparison "$before" "$after" "$changes" ${result.before} ${result.after}`,
                ].join('\n')}
              </code>
            </pre>
          </details>
          <ComparisonChanges
            expandOutcomes={outcomes === 'open'}
            savedAfter={true}
            result={result}
            lang={session.lang}
            pathname={pathname}
            query={{ before: result.before, after: result.after }}
            offset={offset!}
            selectedChange={Number(change)}
          />
        </>
      )}
    </>
  );
}
