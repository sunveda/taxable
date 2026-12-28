import { isTimeZone } from '@svdt/domain';
import Link from 'next/link';
import { t, type Lang } from '../../../../../lib/i18n';
import type { SavedTotal } from '../../../../../lib/api-types';
import {
  contributorPageSize,
  selectIncomeCategory,
  selectFormTotal,
  selectRecordTotal,
  selectFigure,
  type disposalTotalFields,
} from '@svdt/tax-engine/figure-path';

export function isContributor(total: string, figure: NonNullable<ReturnType<typeof selectFigure>>) {
  const form = selectFormTotal(total);
  if (form) return figure.collection === 'summary/form8949' && figure.field === form.field;
  const record = selectRecordTotal(total);
  return (
    record?.collection === figure.collection &&
    figure.field === (record.collection === 'disposals' ? record.field : 'value')
  );
}

// Totals count a filtered set of rows. Their JSON pointers retain the original, sparse indices.
export function completeContributorPage(result: SavedTotal, offset: number) {
  const { lines, totalLines, nextOffset, path } = result;
  const end = Math.min(totalLines, offset + contributorPageSize);
  if (
    result.offset !== offset ||
    !Number.isSafeInteger(totalLines) ||
    totalLines < 0 ||
    !Array.isArray(lines) ||
    lines.length !== Math.max(0, end - offset) ||
    nextOffset !== (end < totalLines ? end : null)
  )
    return false;
  let previous = -1;
  for (const line of lines) {
    const figure = typeof line?.path === 'string' ? selectFigure(line.path) : null;
    if (
      !figure ||
      !isContributor(path, figure) ||
      typeof line.value !== 'string' ||
      figure.index <= previous ||
      figure.index < offset
    )
      return false;
    previous = figure.index;
  }
  return true;
}

export function SavedScope({
  lang,
  jurisdiction,
  taxYear,
  timeZone,
}: {
  lang: Lang;
  jurisdiction: string | undefined;
  taxYear: number | undefined;
  timeZone: string | undefined;
}) {
  if (
    (jurisdiction !== 'jp' && jurisdiction !== 'us') ||
    taxYear === undefined ||
    !Number.isInteger(taxYear) ||
    taxYear < 1000 ||
    taxYear > 9999
  )
    return null;
  const labels = t(lang);
  return (
    <p className="muted">
      {labels.report.savedScope} · {labels.jurisdiction[jurisdiction]} · {labels.yearLabel(taxYear)}
      {typeof timeZone === 'string' &&
        timeZone.length <= 128 &&
        isTimeZone(timeZone) &&
        ' · ' + timeZone}
    </p>
  );
}

export function TotalDetail({
  comparison,
  result,
  field,
  pathname,
  offset,
  listOffset,
  lang,
}: {
  comparison?: { comparison: string } | undefined;
  result: SavedTotal;
  field: (typeof disposalTotalFields)[number] | 'value';
  pathname: string;
  offset: number;
  listOffset: string;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const path = result.path;
  const last = Math.max(
    0,
    Math.floor((result.totalLines - 1) / contributorPageSize) * contributorPageSize,
  );
  function jump(target: number, label: string) {
    return (
      <Link
        prefetch={false}
        href={{ pathname, query: { path, offset: target, listOffset, ...comparison } }}
      >
        {label}
      </Link>
    );
  }
  const category = selectIncomeCategory(path);
  const form = result.kind === 'form8949_total';
  const section = form ? 'summary/form8949' : result.collection;
  const japaneseLabels = {
    income: tr.taxableReceiptsTotal,
    expenses: tr.savedExpenseTotal,
    disposals: tr.savedDisposalTotals,
  };
  let totalLabel: string;
  switch (result.kind) {
    case 'form8949_total':
      totalLabel = tr.partTotals;
      break;
    case 'us_term_total':
      totalLabel = tr[result.bucket];
      break;
    case 'us_ordinary_income':
      totalLabel = tr.usOrdinaryIncome;
      break;
    case 'jp_record_total':
      totalLabel = japaneseLabels[result.collection];
      break;
  }
  return (
    <>
      <a
        href={
          pathname + '?' + new URLSearchParams({ section, offset: listOffset }) + '#figure-' + path
        }
      >
        {tr.backToFigures}
      </a>
      <p>
        {tr.reportId} <code className="figure-id">{result.reportId}</code>
      </p>
      <section className="card">
        <SavedScope
          lang={lang}
          jurisdiction={result.jurisdiction}
          taxYear={result.taxYear}
          timeZone={result.timeZone}
        />
        <h2>
          {form
            ? (result.part === 'I' ? tr.shortPart : tr.longPart) + ' · ' + tr[field]
            : result.collection === 'disposals'
              ? totalLabel + ' · ' + tr[field]
              : category
                ? totalLabel + ' · ' + tr.incomeCategory[category]
                : totalLabel}
        </h2>
        <dl className="breakdown saved-amounts">
          <dt>{totalLabel}</dt>
          <dd>
            {result.value} {result.unit}
          </dd>
          <dt>{tr.sumOfLines}</dt>
          <dd>
            {result.lineSum} {result.unit}
          </dd>
          {result.kind === 'us_ordinary_income' && result.reportedOrdinaryIncome !== null && (
            <>
              <dt id="reported-ordinary-income">{tr.savedReportedIncome}</dt>
              <dd>
                {result.reportedOrdinaryIncome} {result.unit}
              </dd>
            </>
          )}
        </dl>
        {!result.matchesRecordedLines && <p role="alert">{tr.totalMismatch}</p>}
      </section>
      <h2>{tr.contributingLines(result.totalLines)}</h2>
      {result.lines.length > 0 ? (
        <div className="table-wrap">
          <table className="saved-contributors">
            <caption>
              {tr.contributorRange(offset + 1, offset + result.lines.length, result.totalLines)}
            </caption>
            <thead>
              <tr>
                <th scope="col">{tr.savedRow}</th>
                <th scope="col">{tr[field]}</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={line.path}>
                  <th scope="row">
                    {line.date && (
                      <>
                        <time dateTime={line.date}>{line.date}</time>
                        <br />
                      </>
                    )}
                    {line.description}
                    <br />
                    <code>{'disposalId' in line ? line.disposalId : line.recordId}</code>
                  </th>
                  <td>
                    <Link
                      prefetch={false}
                      id={'contributor-' + line.path}
                      href={{
                        pathname,
                        query: {
                          path: line.path,
                          fromTotal: path,
                          offset,
                          listOffset,
                          ...comparison,
                        },
                      }}
                    >
                      {line.value} {result.unit}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{tr.noFigures}</p>
      )}
      <p>
        {offset > contributorPageSize && jump(0, tr.firstContributors)}{' '}
        {offset > 0 &&
          jump(
            offset >= result.totalLines ? last : Math.max(0, offset - contributorPageSize),
            offset >= result.totalLines ? tr.lastContributors : tr.previousRows,
          )}{' '}
        {result.nextOffset !== null && jump(result.nextOffset, tr.nextRows)}{' '}
        {result.nextOffset !== null && result.nextOffset < last && jump(last, tr.lastContributors)}
      </p>
    </>
  );
}
