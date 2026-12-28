import { correctionsBySource } from '@svdt/tax-engine/report-provenance';
import Link from 'next/link';
import type { Calculation } from '../../../../../lib/api-types';
import { correctionLinks } from '../../../../../lib/correction-links';
import { dateTime } from '../../../../../lib/format';
import { correctionReason, t, type Lang } from '../../../../../lib/i18n';

export function SourceCorrections({
  back,
  report,
  sourceId,
  correctionId,
  pathname,
  query,
  lang,
}: {
  report: Calculation;
  back?: { href: string; query: { outcome: string; compared: string } } | undefined;
  sourceId?: string;
  correctionId: string;
  pathname: string;
  query: {
    section: string | undefined;
    offset: string;
    history?: string;
    historyPage?: string;
    historySource?: string;
  };
  lang: Lang;
}) {
  if (!report.correctionHistory?.length || (!sourceId && !correctionId)) return null;
  const related =
    sourceId === undefined
      ? report.correctionHistory
      : (correctionsBySource(report.correctionHistory, report.transferMatches).get(sourceId) ?? []);
  const entries = correctionId ? related.filter((entry) => entry.id === correctionId) : related;
  if (!entries.length) return null;
  const outcomes = new Map(report.overrides.map((outcome) => [outcome.overrideId, outcome]));
  const { originals, withdrawals } = correctionLinks(related, outcomes);
  const recordLink = (id: string) => (
    <Link
      prefetch={false}
      href={{
        pathname,
        query: {
          ...query,
          ...back?.query,
          correction: id,
          ...(sourceId !== undefined && { event: sourceId }),
        },
        hash: 'linked-corrections',
      }}
    >
      <code className="figure-id">{id}</code>
    </Link>
  );
  const { report: labels, fixes } = t(lang);
  return (
    <section id="linked-corrections" className="card">
      <h2>{sourceId === undefined ? labels.correctionDetails : labels.linkedCorrections}</h2>
      <p className="small muted figure-id">
        {labels.title(report.taxYear)} · {report.reportingCurrency} · {report.timeZone}
      </p>
      {back && (
        <p>
          <a href={back.href}>{labels.backToOutcome}</a>
        </p>
      )}
      {query.history && <a href="#saved-corrections">{labels.savedCorrections}</a>}
      <ol>
        {entries.map((entry) => {
          const candidate = outcomes.get(entry.id);
          const outcome = candidate?.eventId === entry.eventId ? candidate : undefined;
          const original = originals.get(entry.id);
          const matchedSource = outcome?.reason === 'matched_transfer_source';
          return (
            <li key={entry.id} className="figure-id">
              <strong>
                {fixes.action(entry.action, report.reportingCurrency, report.timeZone)}
              </strong>
              {entry.action.type === 'revoke' && (
                <>
                  {' '}
                  ·{' '}
                  {original ? (
                    recordLink(original)
                  ) : (
                    <code className="figure-id">{entry.action.overrideId}</code>
                  )}
                </>
              )}
              {withdrawals.get(entry.id)?.map((id) => (
                <div key={id}>
                  {labels.withdrawalRecord} {recordLink(id)}
                </div>
              ))}
              {!outcome && <div>{fixes.statusUnavailable}</div>}
              {outcome && (
                <div>
                  {matchedSource
                    ? fixes.matchedSourceCorrection(entry.eventId)
                    : (fixes.status[outcome.status] ?? outcome.status)}
                </div>
              )}
              {outcome?.status === 'not_applicable' && (
                <div>{correctionReason(lang, outcome.reason)}</div>
              )}
              <div>
                {labels.correctionId} <code className="figure-id">{entry.id}</code>
              </div>
              <div>
                {fixes.event} · <code className="figure-id">{entry.eventId}</code>
              </div>
              <div className="small muted">
                {entry.author} ·{' '}
                <time dateTime={entry.createdAt}>
                  {dateTime(entry.createdAt, lang, report.timeZone)}
                </time>
              </div>
              {entry.note && (
                <div className="correction-history-note">
                  <strong>{fixes.note}</strong>
                  <div>{entry.note}</div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
