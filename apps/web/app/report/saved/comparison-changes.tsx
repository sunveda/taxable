import Link from 'next/link';
import type { SavedReportComparison } from '../../../lib/api-types';
import { t, type Lang } from '../../../lib/i18n';

export function ComparisonChanges({
  result,
  lang,
  pathname,
  query,
  offset,
}: {
  result: SavedReportComparison;
  lang: Lang;
  pathname: string;
  query: Record<string, string>;
  offset: string;
}) {
  const tr = t(lang).report;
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
                      <code>{JSON.stringify(change.before)}</code>
                    )}
                  </td>
                  <td>
                    {change.change === 'removed' ? (
                      <em>{tr.absent}</em>
                    ) : (
                      <code>{JSON.stringify(change.after)}</code>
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
