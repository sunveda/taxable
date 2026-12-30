import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { YenBreakdown } from './yen-breakdown';
import { t } from '../lib/i18n';

it.each(['en', 'ja'] as const)(
  'keeps the signed result separate from the taxable figure in %s',
  (lang) => {
    const { report, overview } = t(lang);
    const html = renderToStaticMarkup(
      <YenBreakdown
        lang={lang}
        reported={{
          revenue: '1025',
          necessaryExpenses: '1152',
          miscellaneousIncome: '-127',
          taxableMiscellaneousIncome: '0',
        }}
        expenseDetails={<a href="#expense-entries">Fees (1)</a>}
      />,
    );
    expect(html).toContain('<dt>' + overview.revenue + '</dt><dd>¥1,025</dd>');
    expect(html).toContain(
      overview.expenses + '<a href="#expense-entries">Fees (1)</a></dt><dd>¥1,152</dd>',
    );
    expect(html).toContain(
      '<dt class="total">' + report.yenPrint.difference + '</dt><dd class="total">−¥127</dd>',
    );
    expect(html).toContain('<dt>' + report.yenPrint.taxable + '</dt><dd>¥0</dd>');
    expect(html).not.toContain(overview.jpHeadline);
  },
);

it.each([
  ['0', '0', '0', '¥0'],
  ['7000', '1000', '6000', '¥6,000'],
  ['900719925474099300005', '1', '900719925474099300004', '¥900,719,925,474,099,300,004'],
] as const)(
  'shows both labels when results agree for revenue %s',
  (revenue, necessaryExpenses, difference, expected) => {
    const html = renderToStaticMarkup(
      <YenBreakdown
        lang="en"
        reported={{
          revenue,
          necessaryExpenses,
          miscellaneousIncome: difference,
          taxableMiscellaneousIncome: difference,
        }}
      />,
    );
    expect(html).toContain(
      'Revenue less necessary expenses</dt><dd class="total">' + expected + '</dd>',
    );
    expect(html).toContain('Taxable amount</dt><dd>' + expected + '</dd>');
    expect(html).not.toContain('−¥0');
    expect(html).not.toContain('expense-entries');
  },
);
