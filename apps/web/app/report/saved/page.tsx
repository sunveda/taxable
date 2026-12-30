import { isTimeZone } from '@svdt/domain';
import Link from 'next/link';
import { historyMarker, savedReportFilters } from './comparison-return';
import { LocalCopy } from './local-copy';
import { getBackend } from '../../../lib/backend';
import { snapshotIdPattern, type SavedCalculation } from '../../../lib/api-types';
import { getSession } from '../../../lib/session';
import { t } from '../../../lib/i18n';

// Saved metadata exposes milliseconds. Only the database can resolve finer ties.
function chronological(rows: SavedCalculation[], order: 'newest' | 'oldest') {
  return rows.every((row, index) => {
    const time = Date.parse(row.savedAt);
    const previous = rows[index - 1];
    if (!Number.isFinite(time)) return false;
    if (!previous) return true;
    return order === 'newest'
      ? time <= Date.parse(previous.savedAt)
      : time >= Date.parse(previous.savedAt);
  });
}

export default async function SavedReports({
  searchParams,
}: {
  searchParams: Promise<{
    cursor?: string;
    error?: string;
    saved?: string;
    before?: string;
    jurisdiction?: string | string[];
    taxYear?: string | string[];
    order?: string | string[];
  }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  if (backend.mode === 'demo')
    return (
      <>
        <h1>{tr.history}</h1>
        <p>{tr.archiveDemo}</p>
        <Link prefetch={false} href="/report">
          {tr.backToReport}
        </Link>
      </>
    );
  const { cursor, error, saved, before, jurisdiction, taxYear, order } = await searchParams;
  const requested =
    typeof before === 'string' && snapshotIdPattern.test(before) ? before : undefined;
  const filters = savedReportFilters(jurisdiction, taxYear, order);
  const filtered = !!(filters?.jurisdiction || filters?.taxYear);
  const customized = filtered || !!filters?.order;
  const result =
    filters &&
    (await backend
      .listSavedCalculations(session.userId, cursor, requested, filters)
      .catch(() => null));
  // Older APIs can silently ignore new query keys. Never label such a page as filtered.
  const confirmed =
    !customized ||
    (result?.filters?.jurisdiction === filters?.jurisdiction &&
      result?.filters?.taxYear === filters?.taxYear &&
      result?.filters?.order === filters?.order &&
      (!filters?.order || (result && chronological(result.data, filters.order))) &&
      result?.data.every(
        (row) =>
          (!filters?.jurisdiction || row.jurisdiction === filters.jurisdiction) &&
          (!filters?.taxYear || row.taxYear === filters.taxYear),
      ));
  const page = confirmed ? result : null;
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
  function pageLink(target: string | null | undefined, label: string) {
    if (typeof target !== 'string' || !snapshotIdPattern.test(target)) return null;
    return (
      <Link
        prefetch={false}
        href={{
          pathname: '/report/saved',
          query: { cursor: target, ...(baseline && { before: baseline }), ...filters },
        }}
      >
        {label}
      </Link>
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
                history: historyMarker(
                  'before',
                  typeof cursor === 'string' && snapshotIdPattern.test(cursor) ? cursor : 'first',
                  filters ?? {},
                ),
              },
            }}
          >
            {tr.chooseAfter}
          </Link>
        ) : (
          <Link
            prefetch={false}
            href={{
              pathname: '/report/saved',
              query: { before: id, ...(cursor && { cursor }), ...filters },
            }}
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
        <Link prefetch={false} href="/report">
          {tr.backToReport}
        </Link>
      </p>
      {/* Reset uncontrolled fields when a link changes the applied search or selection. */}
      <form
        key={JSON.stringify([filters, cursor, baseline])}
        className="row"
        method="get"
        action="/report/saved"
      >
        {baseline && <input type="hidden" name="before" value={baseline} />}
        <label>
          {tr.savedCountry}
          <select name="jurisdiction" defaultValue={filters?.jurisdiction ?? ''}>
            <option value="">{tr.allCountries}</option>
            {(['jp', 'us'] as const).map((key) => (
              <option key={key} value={key}>
                {t(session.lang).jurisdiction[key]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr.savedYear}
          <input
            name="taxYear"
            inputMode="numeric"
            pattern="[0-9]{4}"
            size={9}
            maxLength={4}
            placeholder={tr.allYears}
            defaultValue={filters?.taxYear ?? ''}
          />
        </label>
        <label>
          {tr.savedOrder}
          <select name="order" defaultValue={filters?.order ?? ''}>
            <option value="">{tr.byReportId}</option>
            <option value="newest">{tr.newestSaved}</option>
            <option value="oldest">{tr.oldestSaved}</option>
          </select>
        </label>
        <button type="submit">{tr.filterSaved}</button>
        {(customized || !filters) && (
          <Link
            prefetch={false}
            href={{ pathname: '/report/saved', query: baseline ? { before: baseline } : {} }}
          >
            {filters?.order ? tr.resetSavedSearch : tr.clearSavedFilters}
          </Link>
        )}
      </form>
      {error && <p role="alert">{error === 'changed' ? tr.changed : tr.archiveError}</p>}
      {filters &&
        !customized &&
        typeof saved === 'string' &&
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
            href={{ pathname: '/report/saved', query: { ...(cursor && { cursor }), ...filters } }}
          >
            {tr.clearBefore}
          </Link>
        </p>
      )}
      {cursor && (
        <p>
          <Link
            prefetch={false}
            href={{
              pathname: '/report/saved',
              query: { ...(baseline && { before: baseline }), ...filters },
            }}
          >
            {tr.firstSaved}
          </Link>
        </p>
      )}
      {!page ? (
        <p role="alert">
          {!filters ? tr.invalidSavedFilters : result ? tr.unconfirmedFilters : tr.archiveError}
        </p>
      ) : page.data.length === 0 ? (
        <p>{filtered ? tr.noFilteredReports : tr.noSaved}</p>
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
      {cursor &&
        page?.previousCursor !== cursor &&
        pageLink(page?.previousCursor, tr.previousSaved)}{' '}
      {pageLink(page?.nextCursor, tr.nextSaved)}
    </>
  );
}
