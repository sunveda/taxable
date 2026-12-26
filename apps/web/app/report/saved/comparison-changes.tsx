import { selectFigure } from '@svdt/tax-engine/figure-path';
import Link from 'next/link';
import type { SavedReportComparison } from '../../../lib/api-types';
import { correctionReason, t, type Lang } from '../../../lib/i18n';
import { copy } from '../identify/copy';

function CorrectionChanges({
  result,
  savedAfter,
  lang,
}: {
  result: SavedReportComparison;
  savedAfter: boolean;
  lang: Lang;
}) {
  const outcomes = result.correctionOutcomes;
  if (!outcomes) return null;
  const { report: tr, fixes } = t(lang);
  const total = outcomes.added + outcomes.removed + outcomes.changed;
  return (
    <section className="card">
      <h2>{tr.outcomeTitle}</h2>
      <p>
        {total
          ? tr.outcomeCounts(outcomes.added, outcomes.removed, outcomes.changed)
          : tr.outcomesSame}
      </p>
      <p className="small muted">{tr.outcomeScope}</p>
      {total > 0 && (
        <details>
          <summary>{tr.showOutcomes(outcomes.rows.length, total)}</summary>
          <ol className="correction-history" role="list">
            {outcomes.rows.map((row) => (
              <li key={JSON.stringify([row.overrideId, row.eventId])}>
                <div>
                  <strong>{tr.correctionId}</strong> · <code>{row.overrideId}</code>
                  <div className="small muted">
                    {fixes.event} · <code>{row.eventId}</code>
                  </div>
                </div>
                <dl className="outcome-pair">
                  {(['before', 'after'] as const).map((side) => {
                    const outcome = row[side];
                    const saved = side === 'before' || savedAfter;
                    const matched = outcome?.reason === 'matched_transfer_source';
                    return (
                      <div key={side}>
                        <dt className="small muted">
                          {side === 'before' ? tr.beforeValue : tr.afterValue}
                        </dt>
                        <dd>
                          {outcome ? (
                            <>
                              <strong>
                                {fixes.status[matched ? 'not_applicable' : outcome.status]}
                              </strong>
                              {outcome.reason && (
                                <div className="small">
                                  {matched
                                    ? fixes.matchedSourceCorrection(row.eventId)
                                    : correctionReason(lang, outcome.reason)}
                                </div>
                              )}
                              {outcome.details && saved && (
                                <Link
                                  prefetch={false}
                                  href={{
                                    pathname: '/report/saved/' + result[side] + '/figures',
                                    query: { correction: row.overrideId },
                                    hash: 'linked-corrections',
                                  }}
                                >
                                  {tr.correctionDetails} ·{' '}
                                  {side === 'before' ? tr.beforeValue : tr.afterValue}
                                </Link>
                              )}
                            </>
                          ) : (
                            <em>{tr.absent}</em>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </li>
            ))}
          </ol>
          {outcomes.rows.length < total && (
            <p>{savedAfter ? tr.allOutcomes : tr.previewOutcomes}</p>
          )}
        </details>
      )}
    </section>
  );
}

export function ComparisonChanges({
  result,
  lang,
  pathname,
  query,
  offset,
  savedAfter,
}: {
  result: SavedReportComparison;
  lang: Lang;
  pathname: string;
  query: Record<string, string>;
  offset: string;
  savedAfter: boolean;
}) {
  const tr = t(lang).report;
  const labels = copy(lang);
  function value(id: string | undefined, path: string, amount: unknown) {
    const text = <code>{JSON.stringify(amount)}</code>;
    return id && typeof amount === 'string' && selectFigure(path) ? (
      <Link
        prefetch={false}
        href={{ pathname: '/report/saved/' + id + '/figures', query: { path } }}
      >
        {text}
      </Link>
    ) : (
      text
    );
  }
  return (
    <>
      <h2>{tr.inputsChanged}</h2>
      {result.lotSelections && (
        <p>
          {labels.count} · {result.lotSelections.before} → {result.lotSelections.after}.{' '}
          {result.lotSelections.unchanged ? labels.equal : labels.different}
        </p>
      )}
      {result.changedInputs.length ? (
        <ul>
          {result.changedInputs.map((input) => (
            <li key={input}>{tr.inputs[input]}</li>
          ))}
        </ul>
      ) : (
        <p>{tr.unchangedInputs}</p>
      )}
      <CorrectionChanges result={result} savedAfter={savedAfter} lang={lang} />
      <h2>{tr.changedOutputs(result.totalChanges)}</h2>
      {result.changes.length ? (
        <div className="table-wrap comparison-table">
          <table>
            <thead>
              <tr>
                <th>{tr.path}</th>
                <th>{tr.beforeValue}</th>
                <th>{tr.afterValue}</th>
              </tr>
            </thead>
            <tbody>
              {result.changes.map((change) => (
                <tr key={change.path}>
                  <th scope="row">
                    <code>{change.path}</code>
                  </th>
                  <td>
                    {change.change === 'added' ? (
                      <em>{tr.absent}</em>
                    ) : (
                      value(result.before, change.path, change.before)
                    )}
                  </td>
                  <td>
                    {change.change === 'removed' ? (
                      <em>{tr.absent}</em>
                    ) : (
                      value(savedAfter ? result.after : undefined, change.path, change.after)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{result.totalChanges ? tr.noPage : tr.noChanges}</p>
      )}
      <p>
        {Number(offset) > 0 && (
          <Link
            prefetch={false}
            href={{
              pathname,
              query: { ...query, offset: Math.max(0, Number(offset) - 50) },
            }}
          >
            {tr.previousChanges}
          </Link>
        )}{' '}
        {result.nextOffset !== null && (
          <Link
            prefetch={false}
            href={{ pathname, query: { ...query, offset: result.nextOffset } }}
          >
            {tr.nextChanges}
          </Link>
        )}
      </p>
    </>
  );
}
