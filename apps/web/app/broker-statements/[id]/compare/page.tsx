import type { BrokerStatementLine } from '@svdt/domain';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { verifyStatementSource } from '../../../../lib/verify-statement-source';
import {
  matchesStatementSnapshot,
  type Statement,
  type StatementMeta,
} from '../../../../lib/broker-statements';
import { dateTime } from '../../../../lib/format';
import { getSession } from '../../../../lib/session';
import { compareStatementRows, type StatementField } from '../../../../lib/statement-diff';
import { brokerCopy } from '../../copy';

type Copy = ReturnType<typeof brokerCopy>;
function display(row: BrokerStatementLine, field: StatementField, tr: Copy) {
  if (field === 'kind') return tr.statuses[row.kind];
  const value = row[field];
  if (typeof value === 'boolean') return value ? tr.yes : tr.no;
  return value ?? tr.missing;
}

function ChangedFields({
  row,
  fields,
  tr,
}: {
  row: BrokerStatementLine;
  fields: readonly StatementField[];
  tr: Copy;
}) {
  const labels = { ...tr, dateSold: tr.sold, dateAcquired: tr.acquired, costBasis: tr.basis };
  return (
    <>
      <strong>
        {tr.line} {row.sourceLine}
      </strong>
      <dl>
        {fields.map((field) => (
          <div key={field}>
            <dt>{labels[field]}</dt>
            <dd>{display(row, field, tr)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export default async function CompareStatements({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ other?: string | string[]; cursor?: string | string[] }>;
}) {
  const { id } = await params;
  const { other, cursor } = await searchParams;
  if (
    (other !== undefined && (typeof other !== 'string' || !other || other === id)) ||
    (cursor !== undefined && typeof cursor !== 'string')
  )
    notFound();
  const session = await getSession();
  const tr = brokerCopy(session.lang);
  const backend = getBackend();
  let baseline: Statement;
  let selected: Statement | undefined;
  let page: Awaited<ReturnType<typeof backend.listStatements>> | undefined;
  try {
    baseline = await backend.getStatement(session.userId, id);
    if (other) selected = await backend.getStatement(session.userId, other);
    else
      page = await backend.listStatements(
        session.userId,
        baseline.accountName,
        baseline.taxYear,
        cursor,
      );
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) notFound();
    return (
      <p role="alert" className="notice error">
        {tr.unavailable}
      </p>
    );
  }
  if (
    selected &&
    (selected.accountName !== baseline.accountName ||
      selected.taxYear !== baseline.taxYear ||
      selected.id === baseline.id)
  )
    notFound();
  if (
    !matchesStatementSnapshot(baseline, id) ||
    (other && (!selected || !matchesStatementSnapshot(selected, other)))
  )
    notFound();
  if (selected) {
    try {
      await Promise.all(
        [baseline, selected].map((statement) =>
          verifyStatementSource(backend, session.userId, statement),
        ),
      );
    } catch {
      return (
        <p role="alert" className="notice error">
          {tr.rowsUnavailable}
        </p>
      );
    }
  }
  const pathname = `/broker-statements/${encodeURIComponent(baseline.id)}/compare`;
  const snapshotLabel = (s: StatementMeta) => (
    <>
      {dateTime(s.createdAt, session.lang, 'UTC')} UTC · {tr.rows} {s.lineCount} ·{' '}
      <code>{s.sha256.slice(0, 12)}</code>
    </>
  );
  const choices = page?.data.filter((s) => s.id !== baseline.id);
  const diff = selected && compareStatementRows(baseline.lines, selected.lines);
  return (
    <>
      <h1>{tr.compareVersions}</h1>
      <p>
        {baseline.accountName} · {baseline.taxYear} · USD
      </p>
      <p>
        {tr.baseline} ·{' '}
        <Link href={`/broker-statements/${encodeURIComponent(baseline.id)}`}>
          {snapshotLabel(baseline)}
        </Link>
      </p>
      {selected && diff ? (
        <>
          <p>
            {tr.otherVersion} ·{' '}
            <Link href={`/broker-statements/${encodeURIComponent(selected.id)}`}>
              {snapshotLabel(selected)}
            </Link>
          </p>
          <Link href={pathname}>{tr.chooseVersion}</Link>
          <section className="card">
            <p>{tr.comparisonRule}</p>
            <p>
              {tr.unchangedRows} · {diff.unchanged}
            </p>
            {diff.differences.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{tr.status}</th>
                      <th>{tr.baseline}</th>
                      <th>{tr.otherVersion}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.differences.map(({ before, after, fields }) => (
                      <tr
                        key={before ? 'before-' + before.sourceLine : 'after-' + after?.sourceLine}
                      >
                        <th scope="row">
                          {before && after
                            ? tr.changedSale
                            : before
                              ? tr.baselineOnly
                              : tr.comparisonOnly}
                          {before && after && (
                            <>
                              <br />
                              <code>{before.saleTransactionId}</code>
                            </>
                          )}
                        </th>
                        <td>
                          {before ? <ChangedFields row={before} fields={fields} tr={tr} /> : '—'}
                        </td>
                        <td>
                          {after ? <ChangedFields row={after} fields={fields} tr={tr} /> : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <h2>{tr.otherVersion}</h2>
          <p>{tr.chooseVersion}</p>
          {choices?.length ? (
            <ul>
              {choices.map((s) => (
                <li key={s.id}>
                  <Link href={{ pathname, query: { other: s.id } }}>{snapshotLabel(s)}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>{tr.noOtherVersion}</p>
          )}
          {page?.nextCursor && (
            <Link href={{ pathname, query: { cursor: page.nextCursor } }}>{tr.more}</Link>
          )}
        </>
      )}
    </>
  );
}
