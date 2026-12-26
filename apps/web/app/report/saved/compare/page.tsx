import { ComparisonChanges } from '../comparison-changes';
import Link from 'next/link';
import { snapshotIdPattern } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';
import { t } from '../../../../lib/i18n';

export default async function CompareReports({
  searchParams,
}: {
  searchParams: Promise<{ before?: string; after?: string; offset?: string }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  const { before, after, offset = '0' } = await searchParams;
  const valid =
    typeof before === 'string' &&
    snapshotIdPattern.test(before) &&
    typeof after === 'string' &&
    snapshotIdPattern.test(after) &&
    typeof offset === 'string' &&
    /^(0|[1-9][0-9]{0,9})$/.test(offset);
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
        <Link href="/report/saved">{tr.history}</Link>
      </p>
      {!result ? (
        <p role="alert">{backend.mode === 'demo' ? tr.archiveDemo : tr.comparisonError}</p>
      ) : (
        <>
          <dl className="report-download">
            <dt>{tr.beforeReport}</dt>
            <dd>
              <a href={'/report/saved/' + result.before + '/download'}>
                <code>{result.before}</code>
              </a>
            </dd>
            <dt>{tr.afterReport}</dt>
            <dd>
              <a href={'/report/saved/' + result.after + '/download'}>
                <code>{result.after}</code>
              </a>
            </dd>
          </dl>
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
          <ComparisonChanges
            savedAfter={true}
            result={result}
            lang={session.lang}
            pathname={pathname}
            query={{ before: result.before, after: result.after }}
            offset={offset}
          />
        </>
      )}
    </>
  );
}
