import { z } from '@hono/zod-openapi';
import { selectIncomeCategory } from '@svdt/tax-engine/figure-path';
import { totalContributors } from './total-contributors';

const savedHeader = z.object({
  reportingCurrency: z.string(),
  summary: z.object({
    model: z.string(),
    incomeTotal: z.string().optional(),
    expenses: z.string().optional(),
  }),
});
const savedRow = z.object({ id: z.string(), asset: z.string(), value: z.string() });
const savedIncome = z.object({ income: z.array(savedRow.extend({ taxable: z.boolean() })) });
const categoryArchive = z.object({
  summary: z.object({ income: z.record(z.string(), z.string()).optional() }),
});
const categorizedIncomes = z.object({
  income: z.array(savedRow.extend({ taxable: z.boolean(), incomeType: z.string() })),
});
const savedExpenses = z.object({ expenses: z.array(savedRow) });

const RecordTotal = z.object({
  reportId: z.string(),
  path: z.string(),
  value: z.string(),
  unit: z.string(),
  lineSum: z.string(),
  matchesRecordedLines: z.boolean(),
  totalLines: z.number().int(),
  lines: z.array(
    z.object({
      path: z.string(),
      recordId: z.string(),
      description: z.string(),
      value: z.string(),
    }),
  ),
  nextOffset: z.number().int().nullable(),
});

export const JapaneseTotalExplanation = RecordTotal.extend({
  kind: z.literal('jp_record_total'),
  collection: z.enum(['income', 'expenses']),
}).openapi('SavedJapaneseRecordTotal');

function* recordContributors(
  payload: unknown,
  collection: 'income' | 'expenses',
  category: string | null,
) {
  const rows = category
    ? categorizedIncomes.parse(payload).income
    : collection === 'income'
      ? savedIncome.parse(payload).income
      : savedExpenses.parse(payload).expenses;
  for (const [index, row] of rows.entries()) {
    if ('taxable' in row && !row.taxable) continue;
    if (category && (!('incomeType' in row) || row.incomeType !== category)) continue;
    yield {
      path: '/' + collection + '/' + index + '/value',
      recordId: row.id,
      description: row.asset,
      value: row.value,
    };
  }
}

export const UsOrdinaryIncomeExplanation = RecordTotal.extend({
  kind: z.literal('us_ordinary_income'),
  collection: z.literal('income'),
  reportedOrdinaryIncome: z.string().nullable(),
}).openapi('SavedUsOrdinaryIncome');

const usIncomeHeader = z.object({
  reportingCurrency: z.string(),
  summary: z.object({
    model: z.string(),
    ordinaryIncome: z.string().optional(),
    reportedOrdinaryIncome: z.string().optional(),
  }),
});

export function explainUsOrdinaryIncome(
  payload: unknown,
  reportId: string,
  path: string,
  offset: number,
) {
  const { summary, reportingCurrency } = usIncomeHeader.parse(payload);
  if (summary.model !== 'us_capital_gains' || summary.ordinaryIncome === undefined) return null;
  const value = summary.ordinaryIncome;
  return {
    kind: 'us_ordinary_income' as const,
    reportId,
    path,
    collection: 'income' as const,
    value,
    unit: reportingCurrency,
    reportedOrdinaryIncome: summary.reportedOrdinaryIncome ?? null,
    ...totalContributors(value, recordContributors(payload, 'income', null), offset),
  };
}

export function explainJapaneseTotal(
  payload: unknown,
  reportId: string,
  path: string,
  collection: 'income' | 'expenses',
  offset: number,
) {
  const { reportingCurrency, summary } = savedHeader.parse(payload);
  if (summary.model !== 'jp_miscellaneous_income') return null;
  const category = selectIncomeCategory(path);
  const value = category
    ? categoryArchive.parse(payload).summary.income?.[category]
    : collection === 'income'
      ? summary.incomeTotal
      : summary.expenses;
  if (value === undefined) return null;
  return {
    kind: 'jp_record_total' as const,
    reportId,
    path,
    value,
    unit: reportingCurrency,
    collection,
    ...totalContributors(value, recordContributors(payload, collection, category), offset),
  };
}
