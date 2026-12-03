import { z } from '@hono/zod-openapi';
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
const savedExpenses = z.object({ expenses: z.array(savedRow) });

export const JapaneseTotalExplanation = z
  .object({
    kind: z.literal('jp_record_total'),
    reportId: z.string(),
    path: z.string(),
    collection: z.enum(['income', 'expenses']),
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
  })
  .openapi('SavedJapaneseRecordTotal');

export function explainJapaneseTotal(
  payload: unknown,
  reportId: string,
  path: string,
  collection: 'income' | 'expenses',
  offset: number,
) {
  const { reportingCurrency, summary } = savedHeader.parse(payload);
  if (summary.model !== 'jp_miscellaneous_income') return null;
  const value = collection === 'income' ? summary.incomeTotal : summary.expenses;
  if (value === undefined) return null;
  function* contributors() {
    const rows =
      collection === 'income'
        ? savedIncome.parse(payload).income
        : savedExpenses.parse(payload).expenses;
    for (const [index, row] of rows.entries()) {
      if ('taxable' in row && !row.taxable) continue;
      yield {
        path: '/' + collection + '/' + index + '/value',
        recordId: row.id,
        description: row.asset,
        value: row.value,
      };
    }
  }
  return {
    kind: 'jp_record_total' as const,
    reportId,
    path,
    value,
    unit: reportingCurrency,
    collection,
    ...totalContributors(value, contributors(), offset),
  };
}
