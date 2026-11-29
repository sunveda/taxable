import Link from 'next/link';
import { getBackend } from '../../../lib/backend';
import { snapshotIdPattern } from '../../../lib/api-types';
import { getSession } from '../../../lib/session';
import { t } from '../../../lib/i18n';

export default async function SavedReports({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; error?: string; saved?: string; before?: string }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  if (backend.mode === 'demo')
    return (
      <>
        <h1>{tr.history}</h1>
        <p>{tr.archiveDemo}</p>
        <Link href="/report">{tr.backToReport}</Link>
      </>
    );
  const { cursor, error, saved, before } = await searchParams;
  const baseline =
    typeof before === 'string' && snapshotIdPattern.test(before) ? before : undefined;
  const page = await backend.listSavedCalculations(session.userId, cursor).catch(() => null);
  return (
    <>
      <h1>{tr.history}</h1>
      <p>
        <Link href="/report">{tr.backToReport}</Link>
      </p>
      {error && <p role="alert">{error === 'changed' ? tr.changed : tr.archiveError}</p>}
      {saved && snapshotIdPattern.test(saved) && !page?.data.some((row) => row.id === saved) && (
        <p>
          <a href={'/report/saved/' + saved + '/download'}>
            {tr.downloadSaved} · <code>{saved}</code>
          </a>
        </p>
      )}
      {baseline && (
        <p className="report-download">
          {tr.beforeReport} · <code>{baseline}</code> ·{' '}
          <Link href="/report/saved">{tr.history}</Link>
        </p>
      )}
      {!page ? (
        <p role="alert">{tr.archiveError}</p>
      ) : page.data.length === 0 ? (
        <p>{tr.noSaved}</p>
      ) : (
        <ul className="report-download">
          {page.data.map((row) => (
            <li key={row.id}>
              <strong>
                {row.jurisdiction.toUpperCase()} · {row.taxYear}
              </strong>{' '}
              · {tr.savedAt}{' '}
              <time dateTime={row.savedAt}>
                {new Intl.DateTimeFormat(session.lang, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }).format(new Date(row.savedAt))}{' '}
                UTC
              </time>
              {' · '}
              <a href={'/report/saved/' + row.id + '/download'}>
                {tr.downloadSaved} · <code>{row.id}</code>
              </a>
              {' · '}
              {baseline ? (
                <Link
                  prefetch={false}
                  href={{
                    pathname: '/report/saved/compare',
                    query: { before: baseline, after: row.id },
                  }}
                >
                  {tr.chooseAfter}
                </Link>
              ) : (
                <Link href={{ pathname: '/report/saved', query: { before: row.id } }}>
                  {tr.chooseBefore}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {page?.nextCursor && (
        <Link
          href={{ pathname: '/report/saved', query: { cursor: page.nextCursor, before: baseline } }}
        >
          {tr.nextSaved}
        </Link>
      )}
    </>
  );
}
