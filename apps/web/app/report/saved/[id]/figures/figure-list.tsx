import Link from 'next/link';
import { fieldsByCollection, type FigureField } from '@svdt/tax-engine/figure-path';
import type { Calculation } from '../../../../../lib/api-types';
import { t, type Lang } from '../../../../../lib/i18n';

export const figurePageSize = 25;

export function FigureList({
  report,
  pathname,
  section,
  offset,
  lang,
}: {
  report: Calculation;
  pathname: string;
  section?: string | undefined;
  offset: number;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const sections = {
    'summary/form8949': {
      label: tr.ledgerLines,
      rows: report.summary.model === 'us_capital_gains' ? (report.summary.form8949 ?? []) : [],
    },
    disposals: { label: tr.disposals, rows: report.disposals },
    income: { label: tr.income, rows: report.income },
    expenses: { label: tr.feeExpenses, rows: report.expenses },
    lots: { label: tr.lotRows, rows: report.lots },
  };
  type Collection = keyof typeof sections;
  const keys = Object.keys(sections) as Collection[];
  const current =
    section && Object.hasOwn(sections, section)
      ? (section as Collection)
      : (keys.find((key) => sections[key].rows.length) ?? 'disposals');
  const rows = sections[current].rows;
  const columns = fieldsByCollection[current].map((field) => ({
    field,
    path: String(field),
    label: tr[field],
    yearEnd: false,
  }));
  if (current === 'lots' && report.lots.some((lot) => lot.yearEnd)) {
    columns.push(
      { field: 'costBasis', path: 'yearEnd/costBasis', label: tr.yearEndCostBasis, yearEnd: true },
      { field: 'quantity', path: 'yearEnd/quantity', label: tr.yearEndQuantity, yearEnd: true },
    );
  }

  return (
    <>
      <nav className="figure-sections" aria-label={tr.figures}>
        <ul>
          {keys
            .filter((key) => key === current || sections[key].rows.length)
            .map((key) => (
              <li key={key}>
                <Link
                  prefetch={false}
                  aria-current={key === current ? 'page' : undefined}
                  href={{ pathname, query: { section: key } }}
                >
                  {sections[key].label} ({sections[key].rows.length})
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      <h2>{sections[current].label}</h2>
      {offset >= rows.length ? (
        <p>{tr.noFigures}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.savedRow}</th>
                {columns.map(({ path, label }) => (
                  <th scope="col" key={path}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(offset, offset + figurePageSize).map((entry, i) => {
                const row: Partial<Record<FigureField | 'asset', string>> = entry;
                const name =
                  'description' in entry
                    ? entry.description
                    : entry.asset + ' · ' + entry.accountId;
                const date =
                  'dateSold' in entry
                    ? entry.dateSold
                    : 'disposedAt' in entry
                      ? entry.disposedAt
                      : 'receivedAt' in entry
                        ? entry.receivedAt
                        : 'paidAt' in entry
                          ? entry.paidAt
                          : entry.acquiredAt;
                const index = offset + i;
                return (
                  <tr key={index}>
                    <th scope="row">
                      {name}
                      <br />
                      <time className="small muted" dateTime={date}>
                        {date}
                      </time>
                    </th>
                    {columns.map(({ field, path, yearEnd }) => {
                      const amounts: Partial<Record<FigureField, string>> | undefined = yearEnd
                        ? report.lots[index]?.yearEnd
                        : row;
                      const amount = amounts?.[field];
                      const unit = field === 'quantity' ? row.asset : report.reportingCurrency;
                      return (
                        <td key={path} className="num">
                          {typeof amount !== 'string' ? (
                            '—'
                          ) : (
                            <Link
                              prefetch={false}
                              href={{
                                pathname,
                                query: { path: '/' + current + '/' + index + '/' + path },
                              }}
                            >
                              {amount} {unit}
                            </Link>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p>
        {offset > 0 && (
          <Link
            prefetch={false}
            href={{
              pathname,
              query: { section: current, offset: Math.max(0, offset - figurePageSize) },
            }}
          >
            {tr.previousRows}
          </Link>
        )}{' '}
        {offset + figurePageSize < rows.length && (
          <Link
            prefetch={false}
            href={{ pathname, query: { section: current, offset: offset + figurePageSize } }}
          >
            {tr.nextRows}
          </Link>
        )}
      </p>
    </>
  );
}
