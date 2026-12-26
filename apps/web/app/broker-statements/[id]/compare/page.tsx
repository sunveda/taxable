import type { BrokerStatementLine } from '@svdt/domain';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { verifyStatementSource } from '../../../../lib/verify-statement-source';
import {
  matchesStatementId,
  type Statement,
  type StatementMeta,
} from '../../../../lib/broker-statements';
import { dateTime } from '../../../../lib/format';
import { getSession } from '../../../../lib/session';
import {
  compareStatementRows,
  type StatementDifference,
  type StatementField,
} from '../../../../lib/statement-diff';
import { brokerCopy } from '../../copy';
import { pageRows, ReviewCell, ReviewPager } from '../statement-review';
import type { Lang } from '../../../../lib/i18n';

type Query = Partial<Record<'other' | 'cursor' | 'difference' | 'page', string | string[]>>;
type Copy = ReturnType<typeof brokerCopy>;
function display(row: BrokerStatementLine, field: StatementField, tr: Copy) {
  if (field === 'kind') return tr.statuses[row.kind];
  const value = row[field];
  if (typeof value === 'boolean') return value ? tr.yes : tr.no;
  return value ?? tr.missing;
}

function fieldLabels(tr: Copy) {
  return { ...tr, dateSold: tr.sold, dateAcquired: tr.acquired, costBasis: tr.basis };
}

function ChangedFields({
  id,
  side,
  row,
  fields,
  tr,
}: {
  id: string;
  side: string;
  row: BrokerStatementLine;
  fields: readonly StatementField[];
  tr: Copy;
}) {
  const labels = fieldLabels(tr);
  return (
    <>
      <Link
        prefetch={false}
        href={{
          pathname: '/broker-statements/' + id,
          query: { line: row.sourceLine },
          hash: 'broker-line-' + row.sourceLine,
        }}
        aria-label={side + ' · ' + tr.line + ' ' + row.sourceLine}
      >
        {tr.line} {row.sourceLine}
      </Link>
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
  searchParams: Promise<Query>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const { other, cursor } = query;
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
  if (!matchesStatementId(baseline, id)) notFound();
  if (
    other &&
    (!selected ||
      !matchesStatementId(selected, other) ||
      selected.accountName !== baseline.accountName ||
      selected.taxYear !== baseline.taxYear ||
      selected.id === baseline.id)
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
          <div className="row">
            <Link href={pathname}>{tr.chooseVersion}</Link>
            <Link
              prefetch={false}
              href={{
                pathname: '/broker-statements/' + selected.id + '/compare',
                query: { other: baseline.id },
              }}
            >
              {tr.swap}
            </Link>
          </div>
          <section className="card">
            <p>{tr.comparisonRule}</p>
            <p>
              {tr.unchangedRows} · {diff.unchanged}
            </p>
            {diff.differences.length > 0 && (
              <Differences
                lang={session.lang}
                baseline={baseline.id}
                other={selected.id}
                differences={diff.differences}
                query={query}
                pathname={pathname}
              />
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

function Differences({
  lang,
  baseline,
  other,
  differences,
  query,
  pathname,
}: {
  lang: Lang;
  baseline: string;
  other: string;
  differences: StatementDifference[];
  query: Query;
  pathname: string;
}) {
  const tr = brokerCopy(lang);
  const labels = fieldLabels(tr);
  const paired = differences.filter((row) => row.before && row.after);
  const categories = [
    { value: '', label: tr.allDifferences, rows: differences },
    { value: 'changed', label: tr.changedSale, rows: paired },
    { value: 'baseline', label: tr.baselineOnly, rows: differences.filter((row) => !row.after) },
    {
      value: 'comparison',
      label: tr.comparisonOnly,
      rows: differences.filter((row) => !row.before),
    },
  ];
  // Unpaired rows display every field. Only paired sales establish field changes.
  const pairedFields = Array.from(new Set(paired.flatMap((row) => row.fields)), (field) => ({
    value: field,
    label: labels[field],
    rows: paired.filter((row) => row.fields.includes(field)),
  }));
  const key = query.difference ?? '';
  const matches = [...categories, ...pairedFields].find((group) => group.value === key)?.rows;
  const option = ({ value, label, rows }: (typeof categories)[number]) => (
    <option key={value} value={value}>
      {label} ({rows.length})
    </option>
  );
  const filters = {
    other,
    ...(typeof key === 'string' && key && matches ? { difference: key } : {}),
  };
  const review = { filters, ...pageRows(matches ?? [], query.page) };
  const pager = (
    <ReviewPager
      lang={lang}
      pathname={pathname}
      review={review}
      total={differences.length}
      differences
    />
  );
  return (
    <div id="statement-review">
      <form
        method="get"
        action={pathname + '#statement-review'}
        className="row fix-filters"
        key={JSON.stringify(filters)}
      >
        <input type="hidden" name="other" value={other} />
        <label>
          {tr.difference}
          <select name="difference" defaultValue={filters.difference ?? ''}>
            {categories.map(option)}
            {pairedFields.length > 0 && (
              <optgroup label={tr.changedField}>{pairedFields.map(option)}</optgroup>
            )}
          </select>
        </label>
        <button type="submit">{tr.showDifferences}</button>
        <Link prefetch={false} href={{ pathname, query: { other }, hash: 'statement-review' }}>
          {tr.resetFilters}
        </Link>
      </form>
      {!matches ? (
        <p role="alert">{tr.invalidDifference}</p>
      ) : !review.count ? (
        <p role="status">{tr.noDifferences}</p>
      ) : (
        <>
          {pager}
          <div className="table-wrap">
            <table
              className="broker-review-table broker-differences"
              role="table"
              aria-label={tr.compareVersions}
            >
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">
                    {tr.status}
                  </th>
                  <th role="columnheader" scope="col">
                    {tr.baseline}
                  </th>
                  <th role="columnheader" scope="col">
                    {tr.otherVersion}
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {review.rows.map(({ before, after, fields }) => (
                  <tr
                    role="row"
                    key={before ? 'before-' + before.sourceLine : 'after-' + after?.sourceLine}
                  >
                    <th role="rowheader" scope="row">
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
                    <ReviewCell label={tr.baseline}>
                      {before ? (
                        <ChangedFields
                          id={baseline}
                          side={tr.baseline}
                          row={before}
                          fields={fields}
                          tr={tr}
                        />
                      ) : (
                        '—'
                      )}
                    </ReviewCell>
                    <ReviewCell label={tr.otherVersion}>
                      {after ? (
                        <ChangedFields
                          id={other}
                          side={tr.otherVersion}
                          row={after}
                          fields={fields}
                          tr={tr}
                        />
                      ) : (
                        '—'
                      )}
                    </ReviewCell>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {review.pages > 1 && review.rows.length > 1 && pager}
        </>
      )}
    </div>
  );
}
