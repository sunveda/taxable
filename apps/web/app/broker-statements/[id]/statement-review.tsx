import type { ReactNode } from 'react';
import Link from 'next/link';
import type { Reconciliation, Statement } from '../../../lib/broker-statements';
import { statementBoxTotals } from '@svdt/importers/worksheet-schedules';
import { brokerCopy } from '../copy';
import type { Lang } from '../../../lib/i18n';

type LedgerRow = Reconciliation['lines'][number];
type WorksheetRow = NonNullable<Reconciliation['form8949Worksheet']>['entries'][number];
export type ReviewQuery = Partial<
  Record<
    'line' | 'status' | 'worksheet' | 'detail' | 'page' | 'unpaired' | 'salesPage',
    string | string[]
  >
>;

const statuses = [
  'matched',
  'proceeds_mismatch',
  'basis_mismatch',
  'basis_missing_noncovered',
  'basis_not_provided',
  'not_in_engine',
  'needs_review',
  'aggregate_review',
  'engine_issue',
] as const satisfies readonly LedgerRow['statuses'][number][];
const stages = [
  'needs_review',
  'verify_basis_correction',
  'draft',
] as const satisfies readonly WorksheetRow['status'][];
// A worksheet line has exactly one reason or one draft box, never both.
const reasons = [
  'unresolved_match',
  'engine_issue',
  'holding_period',
  'basis_reporting_unknown',
  'reported_basis_missing',
  'proceeds_difference',
] as const satisfies readonly Extract<WorksheetRow, { status: 'needs_review' }>['reason'][];
const boxes = ['G', 'H', 'J', 'K'] as const satisfies readonly Exclude<
  WorksheetRow,
  { status: 'needs_review' }
>['columns']['box'][];
const details = [...reasons, ...boxes] as const;
function worksheetDetail(row: WorksheetRow) {
  return row.status === 'needs_review' ? row.reason : row.columns.box;
}
const pageSize = 25;

// Only attach the calculation to the verified CSV when every source line occurs
// exactly once in each available schedule. Returned array positions are not IDs.
export function indexComparison(statement: Statement, comparison: Reconciliation) {
  const worksheet = comparison.form8949Worksheet;
  if (
    !Array.isArray(comparison.lines) ||
    (worksheet?.status === 'available' && !Array.isArray(worksheet.entries))
  )
    return null;
  const byLine = new Map(comparison.lines.map((row) => [row.sourceLine, row]));
  const entries = worksheet?.status === 'available' ? worksheet.entries : undefined;
  const drafts = new Map(entries?.map((row) => [row.sourceLine, row]));
  if (
    comparison.lines.length !== statement.lines.length ||
    byLine.size !== statement.lines.length ||
    (entries &&
      (entries.length !== statement.lines.length || drafts.size !== statement.lines.length)) ||
    !statement.lines.every(
      ({ sourceLine }) => byLine.has(sourceLine) && (!entries || drafts.has(sourceLine)),
    )
  )
    return null;
  return { comparison, byLine, drafts };
}

function choice<T extends string>(values: readonly T[], value: string | string[] | undefined) {
  return values.find((v) => v === value);
}

export function reviewLines(
  statement: Statement,
  index: ReturnType<typeof indexComparison>,
  query: ReviewQuery,
) {
  const hasWorksheet = index?.comparison.form8949Worksheet?.status === 'available';
  const status = index && choice(statuses, query.status);
  const worksheet = hasWorksheet && choice(stages, query.worksheet);
  const detail = hasWorksheet && choice(details, query.detail);
  const line =
    typeof query.line === 'string' &&
    /^[1-9]\d*$/.test(query.line) &&
    Number.isSafeInteger(Number(query.line))
      ? query.line
      : undefined;
  const invalid = Boolean(
    (query.line && !line) ||
    (index && query.status && !status) ||
    (hasWorksheet && query.worksheet && !worksheet) ||
    (hasWorksheet && query.detail && !detail),
  );
  const matches = invalid
    ? []
    : statement.lines.filter((source) => {
        const key = source.sourceLine;
        return (
          (!line || String(key) === line) &&
          (!status || index?.byLine.get(key)?.statuses.includes(status)) &&
          (!worksheet || index?.drafts.get(key)?.status === worksheet) &&
          (!detail || worksheetDetail(index.drafts.get(key)!) === detail)
        );
      });
  const pagination = pageRows(matches, query.page);
  const { rows } = pagination;
  const entries = hasWorksheet ? rows.map((row) => index.drafts.get(row.sourceLine)!) : [];
  const filters = {
    ...(status && { status }),
    ...(worksheet && { worksheet }),
    ...(detail && { detail }),
    ...(line && { line }),
  };
  return { filters, invalid, entries, ...pagination };
}

export function pageRows<T>(matches: T[], requestedPage: string | string[] | undefined) {
  const requested =
    typeof requestedPage === 'string' && /^[1-9]\d*$/.test(requestedPage)
      ? Number(requestedPage)
      : 1;
  const pages = Math.ceil(matches.length / pageSize);
  const page = Math.min(Math.max(1, pages), Number.isSafeInteger(requested) ? requested : 1);
  const start = (page - 1) * pageSize;
  const rows = matches.slice(start, start + pageSize);
  return { rows, page, pages, start, count: matches.length };
}

type Unpaired = Reconciliation['unpairedDisposals'][number];
const saleStatuses = [
  'needs_review',
  'not_on_form',
] as const satisfies readonly Unpaired['status'][];

export function reviewSales(rows: Unpaired[], query: ReviewQuery) {
  const unpaired = choice(saleStatuses, query.unpaired);
  const invalid = Boolean(query.unpaired && !unpaired);
  const matches = invalid ? [] : unpaired ? rows.filter((row) => row.status === unpaired) : rows;
  return {
    filters: { ...(unpaired && { unpaired }) },
    invalid,
    ...pageRows(matches, query.salesPage),
  };
}

// Keep the other list on its current page. Never propagate arbitrary query text
// or silently turn an invalid filter into a broader selection.
export function keepPage(
  view: ReturnType<typeof reviewSales> | ReturnType<typeof reviewLines>,
  list: 'sales' | 'lines',
): Record<string, string> {
  const sales = list === 'sales';
  return {
    ...view.filters,
    ...(view.invalid && { [sales ? 'unpaired' : 'line']: 'invalid' }),
    ...(view.page > 1 && { [sales ? 'salesPage' : 'page']: String(view.page) }),
  };
}

function KeepFilters({ keep }: { keep: Record<string, string> }) {
  return Object.entries(keep).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

export function ReviewCell({
  label,
  children,
  span,
}: {
  label: string;
  children: ReactNode;
  span?: number;
}) {
  return (
    <td role="cell" colSpan={span}>
      <span className="broker-field" aria-hidden="true">
        {label}
      </span>
      <div>{children}</div>
    </td>
  );
}

type PagingProps<T = ReturnType<typeof reviewLines>> = {
  lang: Lang;
  pathname: string;
  review: T;
  keep?: Record<string, string>;
  total: number;
};

export function ReviewPager({
  lang,
  pathname,
  review,
  total,
  differences,
  keep,
  sales,
}: PagingProps<ReturnType<typeof pageRows> & { filters: Record<string, string> }> & {
  differences?: boolean;
  sales?: boolean;
}) {
  const tr = brokerCopy(lang);
  const { filters, page, pages, start, count, rows } = review;
  const href = (target: number) => ({
    pathname,
    query: { ...keep, ...filters, ...(target > 1 && { [sales ? 'salesPage' : 'page']: target }) },
    hash: sales ? 'unpaired-sales' : 'statement-review',
  });
  return (
    <div className="row broker-pager">
      <span>
        {(differences ? tr.differenceRange : tr.rowRange)(
          start + 1,
          start + rows.length,
          count,
          total,
        )}
      </span>
      {page > 1 && (
        <Link href={href(page - 1)} prefetch={false}>
          {tr.previousRows}
        </Link>
      )}
      {page < pages && (
        <Link href={href(page + 1)} prefetch={false}>
          {tr.more}
        </Link>
      )}
    </div>
  );
}

export function SalesControls({
  lang,
  pathname,
  review,
  keep = {},
  rows,
}: Omit<PagingProps<ReturnType<typeof reviewSales>>, 'total'> & { rows: Unpaired[] }) {
  const tr = brokerCopy(lang);
  const { filters, invalid, count } = review;
  return (
    <>
      <form
        className="row fix-filters"
        method="get"
        action={pathname + '#unpaired-sales'}
        key={JSON.stringify(filters)}
      >
        <KeepFilters keep={keep} />
        <label>
          {tr.saleResult}
          <select name="unpaired" defaultValue={filters.unpaired ?? ''}>
            <option value="">
              {tr.allRows} ({rows.length})
            </option>
            {saleStatuses.map((status) => (
              <option key={status} value={status}>
                {tr.statuses[status]} ({rows.filter((row) => row.status === status).length})
              </option>
            ))}
          </select>
        </label>
        <button type="submit">{tr.applyFilters}</button>
        <Link href={{ pathname, query: keep, hash: 'unpaired-sales' }} prefetch={false}>
          {tr.resetFilters}
        </Link>
      </form>
      {invalid ? (
        <p role="alert">{tr.invalidSale}</p>
      ) : !count ? (
        <p role="status">{tr.noSales}</p>
      ) : (
        <ReviewPager
          sales
          lang={lang}
          pathname={pathname}
          review={review}
          keep={keep}
          total={rows.length}
        />
      )}
    </>
  );
}

export function ReviewControls({
  lang,
  pathname,
  index,
  keep = {},
  review,
  total,
}: PagingProps & { index: ReturnType<typeof indexComparison> }) {
  const tr = brokerCopy(lang);
  const { filters, invalid, count } = review;
  const worksheet = index?.comparison.form8949Worksheet;
  const subtotals = statementBoxTotals(worksheet);
  const counts = new Map<string, number>();
  if (worksheet?.status === 'available') {
    for (const row of worksheet.entries) {
      const detail = worksheetDetail(row);
      counts.set(detail, (counts.get(detail) ?? 0) + 1);
    }
  }
  function options<T extends (typeof details)[number]>(
    label: string,
    values: readonly T[],
    name: (value: T) => string,
  ) {
    const choices = values.filter((value) => counts.has(value) || filters.detail === value);
    if (!choices.length) return null;
    return (
      <optgroup label={label}>
        {choices.map((value) => (
          <option key={value} value={value}>
            {name(value)} ({counts.get(value) ?? 0})
          </option>
        ))}
      </optgroup>
    );
  }
  return (
    <>
      {subtotals && subtotals.length > 0 && (
        <details className="report-download">
          <summary>{tr.statementTotals}</summary>
          <p className="small">{tr.statementTotalsNote}</p>
          {subtotals.map((row) => (
            <div
              className="report-download"
              key={row.status + row.box}
              style={{ overflowWrap: 'anywhere', marginBlock: '1rem' }}
            >
              <Link
                prefetch={false}
                href={{
                  pathname,
                  query: { ...keep, worksheet: row.status, detail: row.box },
                  hash: 'statement-review',
                }}
              >
                {tr.statuses[row.status]} · {tr.box} {row.box} ({row.rows})
              </Link>
              <div>
                {tr.proceeds} · {row.proceeds}
              </div>
              <div>
                {tr.basis} · {row.costBasis}
              </div>
              {row.adjustment !== null && (
                <div>
                  {tr.adjust} B · {row.adjustment}
                </div>
              )}
              <strong>
                {tr.gain} · {row.gain}
              </strong>
            </div>
          ))}
        </details>
      )}
      <form
        className="row fix-filters"
        method="get"
        action={pathname + '#statement-review'}
        key={JSON.stringify(filters)}
      >
        <KeepFilters keep={keep} />
        {index && (
          <label>
            {tr.ledgerResult}
            <select name="status" defaultValue={filters.status ?? ''}>
              <option value="">
                {tr.allRows} ({total})
              </option>
              {statuses.map((status) => {
                const n = index.comparison.lines.filter((row) =>
                  row.statuses.includes(status),
                ).length;
                return n || status === filters.status ? (
                  <option key={status} value={status}>
                    {tr.statuses[status]} ({n})
                  </option>
                ) : null;
              })}
            </select>
          </label>
        )}
        {worksheet?.status === 'available' && (
          <label>
            {tr.worksheetResult}
            <select name="worksheet" defaultValue={filters.worksheet ?? ''}>
              <option value="">
                {tr.allRows} ({total})
              </option>
              {stages.map((stage) => {
                const n = worksheet.entries.filter((entry) => entry.status === stage).length;
                return n || stage === filters.worksheet ? (
                  <option key={stage} value={stage}>
                    {tr.statuses[stage]} ({n})
                  </option>
                ) : null;
              })}
            </select>
          </label>
        )}
        {worksheet?.status === 'available' && (
          <label>
            {tr.worksheetDetail}
            <select name="detail" defaultValue={filters.detail ?? ''}>
              <option value="">
                {tr.allRows} ({total})
              </option>
              {options(tr.reason, reasons, (reason) => tr.statuses[reason])}
              {options(tr.draftBox, boxes, (box) => tr.box + ' ' + box)}
            </select>
          </label>
        )}
        <label>
          {tr.line}
          <input
            name="line"
            type="text"
            inputMode="numeric"
            size={10}
            defaultValue={filters.line ?? ''}
          />
        </label>
        <button type="submit">{tr.applyFilters}</button>
        <Link href={{ pathname, query: keep, hash: 'statement-review' }} prefetch={false}>
          {tr.resetFilters}
        </Link>
      </form>
      {index && <p className="small muted">{tr.filterScope}</p>}
      {invalid ? (
        <p role="alert">{tr.invalidFilter}</p>
      ) : !count ? (
        <p role="status">{tr.noRows}</p>
      ) : (
        <ReviewPager keep={keep} lang={lang} pathname={pathname} review={review} total={total} />
      )}
    </>
  );
}
