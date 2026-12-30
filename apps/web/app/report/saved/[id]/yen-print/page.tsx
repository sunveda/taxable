import Link from 'next/link';
import { comparisonReturn, reportedYenField, type YenField } from '../../comparison-return';
import { WorksheetLink } from '../worksheet-link';
import { SavedScope } from '../figures/total-detail';
import { qty } from '../../../../../lib/format';
import { dec, max, roundTo, ZERO } from '@svdt/domain';
import { jp } from '@svdt/rule-packs';
import type { Calculation } from '../../../../../lib/api-types';
import { verifiedPrintReport } from '../verified-print-report';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { PrintButton } from '../ledger-print/print-button';
import '../ledger-print/ledger.css';
import './yen.css';

// Check the saved totals with the matching pack. Never substitute a newer year's figures.
function worksheet(report: Calculation) {
  const { summary: s, rulePack, taxYear } = report;
  if (
    rulePack?.id !== 'jp' ||
    rulePack.version !== jp.version ||
    report.reportingCurrency !== 'JPY' ||
    !Number.isInteger(taxYear) ||
    taxYear < jp.supportedYears.from ||
    taxYear > jp.supportedYears.to ||
    !Array.isArray(report.issues) ||
    s?.model !== 'jp_miscellaneous_income' ||
    !s.disposals ||
    !s.reported
  )
    return null;
  const { proceeds, costBasis, sellingCosts } = s.disposals;
  const { revenue, necessaryExpenses, miscellaneousIncome, taxableMiscellaneousIncome } =
    s.reported;
  if (
    ![proceeds, costBasis, sellingCosts, s.incomeTotal, s.expenses].every(
      (value) => typeof value === 'string' && /^-?\d{1,60}(?:\.\d{1,120})?$/.test(value),
    ) ||
    ![revenue, necessaryExpenses, miscellaneousIncome, taxableMiscellaneousIncome].every(
      (value) => typeof value === 'string' && /^-?\d{1,60}$/.test(value),
    )
  )
    return null;
  const gross = dec(proceeds).plus(s.incomeTotal);
  const costs = dec(costBasis).plus(sellingCosts).plus(s.expenses);
  const { decimalPlaces, mode } = jp.reportRounding;
  const difference = dec(revenue).minus(necessaryExpenses);
  if (
    !roundTo(gross, decimalPlaces, mode).eq(revenue) ||
    !roundTo(costs, decimalPlaces, mode).eq(necessaryExpenses) ||
    !difference.eq(miscellaneousIncome) ||
    !max(difference, ZERO).eq(taxableMiscellaneousIncome)
  )
    return null;
  return { s, gross: gross.toFixed(), costs: costs.toFixed() };
}

export default async function YenPrint({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ path?: string | string[]; comparison?: string | string[] }>;
}) {
  const { id } = await params;
  const { userId, lang } = await getSession();
  const { report: tr, overview } = t(lang);
  const copy = tr.yenPrint;
  const unavailable = (
    <>
      <h1>{copy.title}</h1>
      <p role="alert">{copy.unavailable}</p>
      <Link href="/report/saved">{tr.history}</Link>
    </>
  );
  const report = await verifiedPrintReport(userId, id);
  if (!report) return unavailable;
  const data = worksheet(report);
  if (!data) return unavailable;
  const { s, gross, costs } = data;
  const query = await searchParams;
  const selected = reportedYenField(query?.path);
  const back = selected && comparisonReturn(query?.comparison, id, '/summary/reported/' + selected);
  const origin = back ? ['yen', selected, back.query.comparison].join(':') : '1';
  const scope = (
    <SavedScope
      lang={lang}
      jurisdiction={report.rulePack.id}
      taxYear={report.taxYear}
      timeZone={report.timeZone}
    />
  );
  const pathname = '/report/saved/' + id + '/figures';
  function reported(label: string, field: YenField) {
    return (
      <div className="yen-total" id={'yen-' + field} tabIndex={-1}>
        <dt>
          {label}
          {field === selected && back && (
            <div className="yen-back">
              {scope}
              <a href={back.href}>{tr.backToChange}</a>
            </div>
          )}
        </dt>
        <dd>{qty(s.reported[field])}</dd>
      </div>
    );
  }
  function row(label: string, value: string, source?: string) {
    return (
      <div className={source ? undefined : 'yen-total'}>
        <dt>
          {source ? (
            <WorksheetLink id={id} path={'/summary/' + source} worksheet={origin}>
              {label}
            </WorksheetLink>
          ) : (
            label
          )}
        </dt>
        <dd>{qty(value)}</dd>
      </div>
    );
  }
  return (
    <article className="ledger-print yen-print">
      <div className="ledger-tools">
        <Link prefetch={false} href={pathname}>
          {tr.figures}
        </Link>
        <Link prefetch={false} href={'/report/saved/' + id + '/issues'}>
          {tr.archivedQueue} ({report.issues.length})
        </Link>
        <PrintButton label={tr.printLedger.print} />
      </div>
      {scope}
      <h1>
        {report.taxYear} · {copy.title} · JPY
      </h1>
      <p>
        {tr.reportId} <code>{id}</code>
      </p>
      <p>{copy.scope}</p>
      <p>
        <strong>
          {tr.printLedger.issues} · {report.issues.length}
        </strong>
      </p>
      <h2>{overview.revenue}</h2>
      <dl>
        {row(tr.proceeds, s.disposals.proceeds, 'disposals/proceeds')}
        {row(tr.taxableReceiptsTotal, s.incomeTotal, 'incomeTotal')}
        {row(copy.before, gross)}
        {reported(copy.whole, 'revenue')}
      </dl>
      <h2>{overview.expenses}</h2>
      <dl>
        {row(tr.costBasis, s.disposals.costBasis, 'disposals/costBasis')}
        {row(tr.sellingCosts, s.disposals.sellingCosts, 'disposals/sellingCosts')}
        {row(overview.feeExpenses, s.expenses, 'expenses')}
        {row(copy.before, costs)}
        {reported(copy.whole, 'necessaryExpenses')}
      </dl>
      <h2>{overview.jpHeadline}</h2>
      <dl>
        {reported(copy.difference, 'miscellaneousIncome')}
        {reported(copy.taxable, 'taxableMiscellaneousIncome')}
      </dl>
    </article>
  );
}
