import { correctionsBySource } from '@svdt/tax-engine/report-provenance';
import Link from 'next/link';
import type { Calculation, OverrideAction } from '../../../../../lib/api-types';
import { dateTime } from '../../../../../lib/format';
import { t, type Lang } from '../../../../../lib/i18n';

const filters = ['all', 'unrecorded', 'excluded', 'spam', 'inactiveSpam'] as const;
const pageSize = 20;

type Selection = {
  history?: (typeof filters)[number];
  historyPage?: string;
  historySource?: string;
};

export function historySelection(
  filter?: string | string[],
  page?: string | string[],
  source?: string | string[],
): Selection | null {
  if (source !== undefined && (typeof source !== 'string' || !source.trim() || !filter))
    return null;
  if (filter === undefined && page === undefined) return {};
  const history = filters.find((key) => key === filter);
  if (
    !history ||
    (page !== undefined && (typeof page !== 'string' || !/^[1-9]\d{0,7}$/.test(page)))
  )
    return null;
  return { history, historyPage: page ?? '1', ...(source && { historySource: source }) };
}

function missingCurrency(action: OverrideAction) {
  return (
    action.type !== 'revoke' &&
    action.type !== 'mark_spam' &&
    action.currency === undefined &&
    (action.type !== 'classify_withdrawal' ||
      (action.as === 'spent' && action.proceeds !== undefined))
  );
}

export function CorrectionIndex({
  report,
  pathname,
  section,
  offset,
  selection,
  correctionId,
  lang,
}: {
  report: Calculation;
  pathname: string;
  section: string | undefined;
  offset: string;
  selection: Selection;
  correctionId: string;
  lang: Lang;
}) {
  if (!report.correctionHistory?.length) return null;
  const { report: tr, fixes } = t(lang);
  const { history, historyPage, historySource } = selection;
  const entries = historySource
    ? (correctionsBySource(report.correctionHistory, report.transferMatches).get(historySource) ??
      [])
    : report.correctionHistory;
  const outcomes = new Map(report.overrides.map((o) => [o.overrideId, o]));
  const all = entries
    .map((entry) => {
      const candidate = outcomes.get(entry.id);
      const outcome = candidate?.eventId === entry.eventId ? candidate : undefined;
      return { entry, outcome };
    })
    .reverse();
  const groups = {
    all,
    // Never promote a flag to an exclusion without a matching archived outcome.
    spam: all.filter(
      ({ entry, outcome }) => entry.action.type === 'mark_spam' && outcome?.status === 'applied',
    ),
    inactiveSpam: all.filter(
      ({ entry, outcome }) => entry.action.type === 'mark_spam' && outcome?.status !== 'applied',
    ),
    unrecorded: all.filter(
      ({ entry, outcome }) => outcome?.status === 'applied' && missingCurrency(entry.action),
    ),
    excluded: all.filter(
      ({ outcome }) =>
        outcome?.status === 'not_applicable' && outcome.reason === 'currency_mismatch',
    ),
  };
  const page = Number(historyPage ?? '1');
  const start = (page - 1) * pageSize;
  const results = groups[history ?? 'all'];
  const browse = (filter: (typeof filters)[number], page = 1) => ({
    pathname,
    query: {
      section,
      offset,
      ...(historySource && { historySource }),
      history: filter,
      historyPage: String(page),
    },
    hash: 'saved-corrections',
  });
  return (
    <section className="card" id="saved-corrections">
      <h2>{tr.savedCorrections}</h2>
      <p className="small muted figure-id">
        {tr.title(report.taxYear)} · {report.reportingCurrency} · {report.timeZone}
      </p>
      <p className="small muted">{tr.correctionScope}</p>
      {historySource && (
        <div className="notice">
          {tr.sourceTransaction} <code className="figure-id">{historySource}</code>
          <p>{tr.correctionsForSource}</p>
          <Link
            prefetch={false}
            href={{
              pathname,
              query: { section, offset, history: 'all', historyPage: '1' },
              hash: 'saved-corrections',
            }}
          >
            {tr.clearCorrectionSource}
          </Link>
        </div>
      )}
      <nav className="figure-sections" aria-label={tr.savedCorrections}>
        <ul>
          {filters
            .filter(
              (key) =>
                (key !== 'spam' && key !== 'inactiveSpam') ||
                history === key ||
                groups.spam.length + groups.inactiveSpam.length > 0,
            )
            .map((key) => (
              <li key={key}>
                <Link
                  prefetch={false}
                  href={browse(key)}
                  aria-current={history === key ? 'page' : undefined}
                >
                  {tr.correctionGroups[key]} ({groups[key].length})
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      {(history === 'spam' || history === 'inactiveSpam') && (
        <p className="small muted">{tr.savedSpamScope}</p>
      )}
      {groups.unrecorded.length > 0 && (!history || history === 'unrecorded') && (
        <p className="notice">{tr.checkCorrectionCurrency}</p>
      )}
      {history && (
        <>
          {start >= results.length ? (
            <p role="status">{tr.noFigures}</p>
          ) : (
            <ol className="correction-history" role="list">
              {results.slice(start, start + pageSize).map(({ entry, outcome }) => (
                <li key={entry.id}>
                  <div>
                    <div className="correction-meta">
                      <time className="small muted" dateTime={entry.createdAt}>
                        {dateTime(entry.createdAt, lang, report.timeZone)}
                      </time>
                      <span className="badge">
                        {outcome?.reason === 'matched_transfer_source'
                          ? fixes.status.not_applicable
                          : outcome
                            ? (fixes.status[outcome.status] ?? outcome.status)
                            : fixes.statusUnavailable}
                      </span>
                    </div>
                    <strong>
                      {fixes.action(entry.action, report.reportingCurrency, report.timeZone)}
                    </strong>
                    <div>
                      {fixes.event} · <code className="figure-id">{entry.eventId}</code>
                    </div>
                    <Link
                      prefetch={false}
                      aria-current={correctionId === entry.id ? 'location' : undefined}
                      href={{
                        pathname,
                        query: { section, offset, ...selection, correction: entry.id },
                        hash: 'correction-sources',
                      }}
                    >
                      {tr.correctionDetails} · <code className="figure-id">{entry.id}</code>
                    </Link>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <nav className="figure-sections" aria-label={tr.correctionPages}>
            <ul>
              {start > 0 && (
                <li>
                  <Link
                    prefetch={false}
                    href={browse(
                      history,
                      Math.max(1, Math.min(page - 1, Math.ceil(results.length / pageSize))),
                    )}
                  >
                    {tr.previousRows}
                  </Link>
                </li>
              )}
              {start + pageSize < results.length && (
                <li>
                  <Link prefetch={false} href={browse(history, page + 1)}>
                    {tr.nextRows}
                  </Link>
                </li>
              )}
              <li>
                <Link
                  prefetch={false}
                  href={{ pathname, query: { section, offset }, hash: 'saved-corrections' }}
                >
                  {tr.hideCorrections}
                </Link>
              </li>
            </ul>
          </nav>
        </>
      )}
    </section>
  );
}
