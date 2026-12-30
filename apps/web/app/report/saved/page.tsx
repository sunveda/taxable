import { isTimeZone } from '@svdt/domain';
import Link from 'next/link';
import { LocalCopy } from './local-copy';
import { getBackend } from '../../../lib/backend';
import { snapshotIdPattern, type SavedCalculation } from '../../../lib/api-types';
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
  const requested =
    typeof before === 'string' && snapshotIdPattern.test(before) ? before : undefined;
  const page = await backend
    .listSavedCalculations(session.userId, cursor, requested)
    .catch(() => null);
  // Older APIs can omit the baseline field. Keep ID-only links in that case.
  const selected =
    requested &&
    (page?.data.find((row) => row.id === requested) ??
      (page?.baseline?.id === requested ? page.baseline : undefined));
  const unavailable = requested && !selected && page?.baseline !== undefined;
  const baseline = unavailable ? undefined : requested;
  function reportPeriod(row: SavedCalculation) {
    const zone =
      typeof row.timeZone === 'string' && isTimeZone(row.timeZone)
        ? row.timeZone
        : tr.missingReportZone;
    return (
      <strong className="saved-period">
        {[row.jurisdiction.toUpperCase(), row.taxYear, zone].join(' · ')}
      </strong>
    );
  }
  function reportLinks(id: string) {
    return (
      <>
        <a href={'/report/saved/' + id + '/download'}>
          {tr.downloadSaved} · <code>{id}</code>
        </a>
        {' · '}
        <Link prefetch={false} href={'/report/saved/' + id + '/figures'}>
          {tr.figures}
        </Link>
        {' · '}
        <Link prefetch={false} href={'/report/saved/' + id + '/issues'}>
          {tr.archivedQueue}
        </Link>
        {' · '}
        <a href={'/report/saved/' + id + '/accountant-package'}>{tr.accountantPackage}</a>
        {' · '}
        <Link prefetch={false} href={'/report/saved/' + id + '/preview'}>
          {tr.preview}
        </Link>
        {' · '}
        {baseline ? (
          <Link
            prefetch={false}
            href={{
              pathname: '/report/saved/compare',
              query: {
                before: baseline,
                after: id,
                history:
                  'before.' +
                  (typeof cursor === 'string' && snapshotIdPattern.test(cursor) ? cursor : 'first'),
              },
            }}
          >
            {tr.chooseAfter}
          </Link>
        ) : (
          <Link
            prefetch={false}
            href={{ pathname: '/report/saved', query: { before: id, ...(cursor && { cursor }) } }}
          >
            {tr.chooseBefore}
          </Link>
        )}
        <LocalCopy key={id} id={id} messages={tr.localCopy} />
        <LocalCopy key={id + '-worksheets'} id={id} messages={tr.localCopy} kind="worksheets" />
        <LocalCopy key={id + '-package'} id={id} messages={tr.localCopy} kind="package" />
      </>
    );
  }
  return (
    <>
      <h1>{tr.history}</h1>
      <p>
        <Link href="/report">{tr.backToReport}</Link>
      </p>
      {error && <p role="alert">{error === 'changed' ? tr.changed : tr.archiveError}</p>}
      {typeof saved === 'string' &&
        snapshotIdPattern.test(saved) &&
        !page?.data.some((row) => row.id === saved) && (
          <div className="report-download">{reportLinks(saved)}</div>
        )}
      {unavailable && <p role="status">{tr.unavailableBaseline}</p>}
      {baseline && (
        <p className="report-download">
          {tr.beforeReport} · {selected && <>{reportPeriod(selected)} · </>}
          <code>{baseline}</code> ·{' '}
          <Link
            prefetch={false}
            href={{ pathname: '/report/saved', query: cursor ? { cursor } : {} }}
          >
            {tr.clearBefore}
          </Link>
        </p>
      )}
      {cursor && (
        <p>
          <Link
            prefetch={false}
            href={{ pathname: '/report/saved', query: baseline ? { before: baseline } : {} }}
          >
            {tr.firstSaved}
          </Link>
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
              {reportPeriod(row)} · {tr.savedAt}{' '}
              <time dateTime={row.savedAt}>
                {new Intl.DateTimeFormat(session.lang, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'UTC',
                }).format(new Date(row.savedAt))}{' '}
                UTC
              </time>
              {' · '}
              {reportLinks(row.id)}
            </li>
          ))}
        </ul>
      )}
      {page?.nextCursor && (
        <Link
          href={{
            pathname: '/report/saved',
            query: { cursor: page.nextCursor, ...(baseline && { before: baseline }) },
          }}
        >
          {tr.nextSaved}
        </Link>
      )}
    </>
  );
}
