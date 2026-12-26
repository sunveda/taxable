import { Fragment } from 'react';
import Link from 'next/link';
import {
  disposalTotalFields,
  usTermBuckets,
  fieldsByCollection,
  selectIncomeCategory,
  type FigureField,
} from '@svdt/tax-engine/figure-path';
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
  const { summary } = report;
  const disposalGroups =
    summary.model === 'jp_miscellaneous_income'
      ? [{ key: 'disposals', title: tr.savedDisposalTotals, amounts: summary.disposals }]
      : usTermBuckets.map((key) => ({ key, title: tr[key], amounts: summary[key] }));
  const recordedGroups = disposalGroups
    .map((group) => ({
      ...group,
      fields: disposalTotalFields.filter((field) => typeof group.amounts?.[field] === 'string'),
    }))
    .filter((group) => group.fields.length > 0);

  function totalLink(path: string) {
    return {
      id: 'figure-' + path,
      prefetch: false as const,
      href: { pathname, query: offset ? { path, listOffset: offset } : { path } },
    };
  }

  return (
    <>
      <nav className="figure-sections" aria-label={tr.figures}>
        <ul>
          {keys
            .filter(
              (key) =>
                key === current ||
                (key === 'disposals' && recordedGroups.length > 0) ||
                (key === 'income' &&
                  report.summary.model === 'us_capital_gains' &&
                  typeof report.summary.ordinaryIncome === 'string') ||
                (report.summary.model === 'jp_miscellaneous_income' &&
                  (key === 'income' || key === 'expenses')) ||
                sections[key].rows.length ||
                (key === 'summary/form8949' &&
                  report.summary.model === 'us_capital_gains' &&
                  !!report.summary.form8949Totals),
            )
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
      {current === 'summary/form8949' &&
        report.summary.model === 'us_capital_gains' &&
        report.summary.form8949Totals && (
          <div className="table-wrap">
            <table>
              <caption>{tr.partTotals}</caption>
              <thead>
                <tr>
                  <th>{tr.ledgerPart}</th>
                  {fieldsByCollection['summary/form8949'].map((field) => (
                    <th key={field}>{tr[field]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(report.summary.form8949Totals).map(([part, amounts]) => (
                  <tr key={part}>
                    <th scope="row">{part === 'partI' ? tr.shortPart : tr.longPart}</th>
                    {fieldsByCollection['summary/form8949'].map((field) => (
                      <td key={field} className="num">
                        <Link {...totalLink('/summary/form8949Totals/' + part + '/' + field)}>
                          {amounts[field]} {report.reportingCurrency}
                        </Link>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {current === 'disposals' &&
        recordedGroups.map(({ key, title, amounts, fields }) => (
          <section key={key}>
            <h2>{title}</h2>
            <dl className="breakdown saved-amounts">
              {fields.map((field) => (
                <Fragment key={field}>
                  <dt>{tr[field]}</dt>
                  <dd>
                    <Link
                      {...totalLink('/summary/' + key + '/' + field)}
                      aria-label={
                        (key === 'disposals' ? tr[field] : title + ' · ' + tr[field]) +
                        ' · ' +
                        amounts[field] +
                        ' ' +
                        report.reportingCurrency
                      }
                    >
                      {amounts[field]} {report.reportingCurrency}
                    </Link>
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      {current === 'income' &&
        report.summary.model === 'us_capital_gains' &&
        typeof report.summary.ordinaryIncome === 'string' && (
          <p>
            <Link {...totalLink('/summary/ordinaryIncome')}>
              {tr.usOrdinaryIncome} · {report.summary.ordinaryIncome} {report.reportingCurrency}
            </Link>
          </p>
        )}
      {report.summary.model === 'jp_miscellaneous_income' &&
        (current === 'income' || current === 'expenses') &&
        typeof report.summary[current === 'income' ? 'incomeTotal' : 'expenses'] === 'string' && (
          <p>
            <Link
              {...totalLink(current === 'income' ? '/summary/incomeTotal' : '/summary/expenses')}
            >
              {current === 'income' ? tr.taxableReceiptsTotal : tr.savedExpenseTotal} ·{' '}
              {current === 'income' ? report.summary.incomeTotal : report.summary.expenses}{' '}
              {report.reportingCurrency}
            </Link>
          </p>
        )}
      {current === 'income' &&
        report.summary.model === 'jp_miscellaneous_income' &&
        report.summary.income &&
        Object.keys(report.summary.income).length > 0 && (
          <table>
            <caption>{tr.taxableReceiptsByCategory}</caption>
            <tbody>
              {Object.entries(report.summary.income).map(([category, amount]) => {
                const path = '/summary/income/' + category;
                const supported = selectIncomeCategory(path);
                return (
                  <tr key={category}>
                    <th scope="row">{supported ? tr.incomeCategory[supported] : category}</th>
                    <td>
                      {supported ? (
                        <Link {...totalLink(path)}>
                          {amount} {report.reportingCurrency}
                        </Link>
                      ) : (
                        <>
                          {amount} {report.reportingCurrency}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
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
                      const pointer = '/' + current + '/' + index + '/' + path;
                      const unit = field === 'quantity' ? row.asset : report.reportingCurrency;
                      return (
                        <td key={path} className="num">
                          {typeof amount !== 'string' ? (
                            '—'
                          ) : (
                            <Link
                              prefetch={false}
                              id={'figure-' + pointer}
                              href={{ pathname, query: { path: pointer } }}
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
