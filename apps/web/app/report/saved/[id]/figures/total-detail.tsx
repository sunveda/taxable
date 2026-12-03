import Link from 'next/link';
import { t, type Lang } from '../../../../../lib/i18n';
import type { SavedTotal } from '../../../../../lib/api-types';
import { selectIncomeCategory, type disposalTotalFields } from '@svdt/tax-engine/figure-path';

export function TotalDetail({
  result,
  field,
  pathname,
  offset,
  listOffset,
  lang,
}: {
  result: SavedTotal;
  field: (typeof disposalTotalFields)[number] | 'value';
  pathname: string;
  offset: number;
  listOffset: string;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const path = result.path;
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
        <h2>
          {form
            ? (result.part === 'I' ? tr.shortPart : tr.longPart) + ' · ' + tr[field]
            : result.collection === 'disposals'
              ? totalLabel + ' · ' + tr[field]
              : category
                ? totalLabel + ' · ' + tr.incomeCategory[category]
                : totalLabel}
        </h2>
        <dl className="breakdown">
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
          <table>
            <thead>
              <tr>
                <th>{tr.savedRow}</th>
                <th>{tr[field]}</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={line.path}>
                  <th scope="row">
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
                        query: { path: line.path, fromTotal: path, offset, listOffset },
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
        {offset > 0 && (
          <Link
            prefetch={false}
            href={{ pathname, query: { path, offset: Math.max(0, offset - 50), listOffset } }}
          >
            {tr.previousRows}
          </Link>
        )}{' '}
        {result.nextOffset !== null && (
          <Link
            prefetch={false}
            href={{ pathname, query: { path, offset: result.nextOffset, listOffset } }}
          >
            {tr.nextRows}
          </Link>
        )}
      </p>
    </>
  );
}
