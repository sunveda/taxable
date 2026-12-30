import type { ReactNode } from 'react';
import type { Summary } from '../lib/api-types';
import { money } from '../lib/format';
import { t, type Lang } from '../lib/i18n';

type Reported = Extract<Summary, { model: 'jp_miscellaneous_income' }>['reported'];

/** Keep the same signed difference and taxable amount as the saved yen worksheet.
 * The engine rounds the two inputs separately. Never derive either result from
 * the displayed breakdown or the exact, pre-rounding transaction totals. */
export function YenBreakdown({
  reported,
  lang,
  expenseDetails,
}: {
  reported: Reported;
  lang: Lang;
  expenseDetails?: ReactNode;
}) {
  const { overview, report } = t(lang);
  return (
    <dl className="breakdown yen-breakdown">
      <dt>{overview.revenue}</dt>
      <dd>{money(reported.revenue, 'JPY')}</dd>
      <dt>
        {overview.expenses}
        {expenseDetails}
      </dt>
      <dd>{money(reported.necessaryExpenses, 'JPY')}</dd>
      <dt className="total">{report.yenPrint.difference}</dt>
      <dd className="total">{money(reported.miscellaneousIncome, 'JPY')}</dd>
      <dt>{report.yenPrint.taxable}</dt>
      <dd>{money(reported.taxableMiscellaneousIncome, 'JPY')}</dd>
    </dl>
  );
}
