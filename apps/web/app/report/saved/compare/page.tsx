import Link from 'next/link';
import { snapshotIdPattern } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { getSession } from '../../../../lib/session';
import { t } from '../../../../lib/i18n';

export default async function CompareReports({
  searchParams,
}: {
  searchParams: Promise<{ before?: string; after?: string; offset?: string }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).report;
  const backend = getBackend();
  const { before, after, offset = '0' } = await searchParams;
  const valid =
    typeof before === 'string' &&
    snapshotIdPattern.test(before) &&
    typeof after === 'string' &&
    snapshotIdPattern.test(after) &&
    typeof offset === 'string' &&
    /^(0|[1-9][0-9]{0,9})$/.test(offset);
  const result =
    valid && backend.mode === 'api'
      ? await backend.compareSavedReports(session.userId, before, after, offset).catch(() => null)
      : null;
  const pathname = '/report/saved/compare';
  return (
    <>
      <h1>{tr.compareTitle}</h1>
      <p>
        <Link href="/report/saved">{tr.history}</Link>
      </p>
      {!result ? (
        <p role="alert">{backend.mode === 'demo' ? tr.archiveDemo : tr.comparisonError}</p>
      ) : (
        <>
          <dl className="report-download">
            <dt>{tr.beforeReport}</dt>
            <dd>
              <a href={'/report/saved/' + result.before + '/download'}>
                <code>{result.before}</code>
              </a>
            </dd>
            <dt>{tr.afterReport}</dt>
            <dd>
              <a href={'/report/saved/' + result.after + '/download'}>
                <code>{result.after}</code>
              </a>
            </dd>
          </dl>
          <Link
            prefetch={false}
            href={{ pathname, query: { before: result.after, after: result.before } }}
          >
            {tr.swap}
          </Link>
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
                  query: { before, after, offset: Math.max(0, Number(offset) - 50) },
                }}
              >
                {tr.previousChanges}
              </Link>
            )}{' '}
            {result.nextOffset !== null && (
              <Link
                prefetch={false}
                href={{ pathname, query: { before, after, offset: result.nextOffset } }}
              >
                {tr.nextChanges}
              </Link>
            )}
          </p>
        </>
      )}
    </>
  );
}
