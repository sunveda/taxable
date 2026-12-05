import Link from 'next/link';
import type { Calculation } from '../../../../../lib/api-types';
import { dateTime } from '../../../../../lib/format';
import { correctionReason, t, type Lang } from '../../../../../lib/i18n';

export function SourceCorrections({
  report,
  sourceId,
  correctionId,
  pathname,
  section,
  offset,
  lang,
}: {
  report: Calculation;
  sourceId: string;
  correctionId: string;
  pathname: string;
  section: string | undefined;
  offset: string;
  lang: Lang;
}) {
  if (!report.correctionHistory?.length) return null;
  const transfer = report.transferMatches.find(
    (match) => match.withdrawalId === sourceId || match.depositId === sourceId,
  );
  const related = report.correctionHistory.filter(
    (entry) => entry.eventId === sourceId || entry.eventId === transfer?.transferId,
  );
  const entries = correctionId ? related.filter((entry) => entry.id === correctionId) : related;
  if (!entries.length) return null;
  const outcomes = new Map(report.overrides.map((outcome) => [outcome.overrideId, outcome]));
  const byId = new Map(related.map((entry) => [entry.id, entry]));
  const withdrawals = new Map<string, string[]>();
  const originals = new Map<string, string>();
  for (const entry of related) {
    if (entry.action.type !== 'revoke' || outcomes.get(entry.id)?.status !== 'applied') continue;
    const target = byId.get(entry.action.overrideId);
    if (
      !target ||
      target.eventId !== entry.eventId ||
      target.action.type === 'revoke' ||
      outcomes.get(target.id)?.status !== 'revoked'
    )
      continue;
    originals.set(entry.id, target.id);
    const ids = withdrawals.get(target.id);
    if (ids) ids.push(entry.id);
    else withdrawals.set(target.id, [entry.id]);
  }
  const recordLink = (id: string) => (
    <Link
      prefetch={false}
      href={{
        pathname,
        query: { section, offset, correction: id, event: sourceId },
        hash: 'linked-corrections',
      }}
    >
      <code className="figure-id">{id}</code>
    </Link>
  );
  const { report: labels, fixes } = t(lang);
  return (
    <section id="linked-corrections" className="card">
      <h2>{labels.linkedCorrections}</h2>
      <ol>
        {entries.map((entry) => {
          const outcome = outcomes.get(entry.id);
          const original = originals.get(entry.id);
          const matchedSource = outcome?.reason === 'matched_transfer_source';
          return (
            <li key={entry.id}>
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
