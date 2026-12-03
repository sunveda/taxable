import { Fragment } from 'react';
import Link from 'next/link';
import {
  disposalTotalFields,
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
  const fields = fieldsByCollection[current];
  const disposalTotals =
    report.summary.model === 'jp_miscellaneous_income' ? report.summary.disposals : undefined;

  const recordedDisposalFields = disposalTotalFields.filter(
    (field) => typeof disposalTotals?.[field] === 'string',
  );

  return (
    <>
      <nav className="figure-sections" aria-label={tr.figures}>
        <ul>
          {keys
            .filter(
              (key) =>
                key === current ||
                (key === 'disposals' && recordedDisposalFields.length > 0) ||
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
                        <Link
                          prefetch={false}
                          href={{
                            pathname,
                            query: { path: '/summary/form8949Totals/' + part + '/' + field },
                          }}
                        >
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
      {current === 'disposals' && disposalTotals && recordedDisposalFields.length > 0 && (
        <section>
          <h2>{tr.savedDisposalTotals}</h2>
          <dl className="breakdown">
            {recordedDisposalFields.map((field) => (
              <Fragment key={field}>
                <dt>{tr[field]}</dt>
                <dd>
                  <Link
                    prefetch={false}
                    href={{ pathname, query: { path: '/summary/disposals/' + field } }}
                    aria-label={
                      tr[field] + ' · ' + disposalTotals[field] + ' ' + report.reportingCurrency
                    }
                  >
                    {disposalTotals[field]} {report.reportingCurrency}
                  </Link>
                </dd>
              </Fragment>
            ))}
          </dl>
        </section>
      )}
      {current === 'income' &&
        report.summary.model === 'us_capital_gains' &&
        typeof report.summary.ordinaryIncome === 'string' && (
          <p>
            <Link prefetch={false} href={{ pathname, query: { path: '/summary/ordinaryIncome' } }}>
              {tr.usOrdinaryIncome} · {report.summary.ordinaryIncome} {report.reportingCurrency}
            </Link>
          </p>
        )}
      {report.summary.model === 'jp_miscellaneous_income' &&
        (current === 'income' || current === 'expenses') &&
        typeof report.summary[current === 'income' ? 'incomeTotal' : 'expenses'] === 'string' && (
          <p>
            <Link
              prefetch={false}
              href={{
                pathname,
                query: {
                  path: current === 'income' ? '/summary/incomeTotal' : '/summary/expenses',
                },
              }}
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
                        <Link prefetch={false} href={{ pathname, query: { path } }}>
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
                {fields.map((field) => (
                  <th scope="col" key={field}>
                    {tr[field]}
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
                    {fields.map((field) => {
                      const amount = row[field];
                      const unit = field === 'quantity' ? row.asset : report.reportingCurrency;
                      return (
                        <td key={field} className="num">
                          {typeof amount === 'string' && (
                            <Link
                              prefetch={false}
                              href={{
                                pathname,
                                query: { path: '/' + current + '/' + index + '/' + field },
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
