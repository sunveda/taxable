import type { Calculation } from '../../../../../lib/api-types';
import { dateTime } from '../../../../../lib/format';
import { correctionReason, t, type Lang } from '../../../../../lib/i18n';

export function correctionSourceIds(report: Calculation, correctionId: string) {
  const sources = report.correctionSourceEventIds ?? [];
  if (!correctionId) return sources;
  const entry = report.correctionHistory?.find((entry) => entry.id === correctionId);
  if (!entry) return [];
  const transfer = report.transferMatches.find((match) => match.transferId === entry.eventId);
  return sources.filter((sourceId) =>
    transfer
      ? sourceId === transfer.withdrawalId || sourceId === transfer.depositId
      : sourceId === entry.eventId,
  );
}

export function SourceCorrections({
  report,
  sourceId,
  correctionId,
  lang,
}: {
  report: Calculation;
  sourceId: string;
  correctionId: string;
  lang: Lang;
}) {
  if (!report.correctionHistory?.length) return null;
  const transfer = report.transferMatches.find(
    (match) => match.withdrawalId === sourceId || match.depositId === sourceId,
  );
  const entries = report.correctionHistory.filter(
    (entry) =>
      (!correctionId || entry.id === correctionId) &&
      (entry.eventId === sourceId || entry.eventId === transfer?.transferId),
  );
  if (!entries.length) return null;
  const outcomes = new Map(report.overrides.map((outcome) => [outcome.overrideId, outcome]));
  const { report: labels, fixes } = t(lang);
  return (
    <section className="card">
      <h2>{labels.linkedCorrections}</h2>
      <ol>
        {entries.map((entry) => {
          const outcome = outcomes.get(entry.id);
          const matchedSource = outcome?.reason === 'matched_transfer_source';
          return (
            <li key={entry.id}>
              <strong>
                {fixes.action(entry.action, report.reportingCurrency, report.timeZone)}
              </strong>
              {entry.action.type === 'revoke' && (
                <>
                  {' '}
                  · <code className="figure-id">{entry.action.overrideId}</code>
                </>
              )}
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
