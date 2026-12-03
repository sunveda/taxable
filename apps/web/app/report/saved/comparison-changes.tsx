import { selectFigure, selectFormTotal, selectRecordTotal } from '@svdt/tax-engine/figure-path';
import Link from 'next/link';
import type { SavedReportComparison } from '../../../lib/api-types';
import { t, type Lang } from '../../../lib/i18n';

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
  function value(id: string | undefined, path: string, amount: unknown) {
    const text = <code>{JSON.stringify(amount)}</code>;
    if (!id || typeof amount !== 'string') return text;
    const roundedIncome = path === '/summary/reportedOrdinaryIncome';
    const evidencePath = roundedIncome ? '/summary/ordinaryIncome' : path;
    if (
      !selectFigure(evidencePath) &&
      !selectFormTotal(evidencePath) &&
      !selectRecordTotal(evidencePath)
    )
      return text;
    return (
      <Link
        prefetch={false}
        href={{
          pathname: '/report/saved/' + id + '/figures',
          query: { path: evidencePath },
          hash: roundedIncome ? 'reported-ordinary-income' : '',
        }}
      >
        {text}
      </Link>
    );
  }
  return (
    <>
      <h2>{tr.inputsChanged}</h2>
      {result.changedInputs.length ? (
        <ul>
          {result.changedInputs.map((input) => (
            <li key={input}>{tr.inputs[input]}</li>
          ))}
        </ul>
      ) : (
        <p>{tr.unchangedInputs}</p>
      )}
      <h2>{tr.changedOutputs(result.totalChanges)}</h2>
      {result.changes.length ? (
        <div className="table-wrap">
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
