import { z } from '@hono/zod-openapi';
import {
  selectIncomeCategory,
  usTermBuckets,
  type disposalTotalFields,
} from '@svdt/tax-engine/figure-path';
import { totalContributors, totalScopeFields } from './total-contributors';

const savedHeader = z.object({
  reportingCurrency: z.string(),
  summary: z.object({
    model: z.string(),
    incomeTotal: z.string().optional(),
    expenses: z.string().optional(),
  }),
});
const savedRow = z.object({ id: z.string(), asset: z.string(), value: z.string() });
const receipt = savedRow.extend({ taxable: z.boolean(), receivedAt: z.unknown().optional() });
const savedIncome = z.object({ income: z.array(receipt) });
const categoryArchive = z.object({
  summary: z.object({ income: z.record(z.string(), z.string()).optional() }),
});
const categorizedIncomes = z.object({
  income: z.array(receipt.extend({ incomeType: z.string() })),
});
const savedExpenses = z.object({
  expenses: z.array(savedRow.extend({ paidAt: z.unknown().optional() })),
});

const RecordTotal = z.object({
  ...totalScopeFields,
  reportId: z.string(),
  path: z.string(),
  value: z.string(),
  unit: z.string(),
  lineSum: z.string(),
  matchesRecordedLines: z.boolean(),
  offset: z.number().int().nonnegative(),
  totalLines: z.number().int().nonnegative(),
  lines: z.array(
    z.object({
      path: z.string(),
      recordId: z.string(),
      description: z.string(),
      date: z.iso.date().optional(),
      value: z.string(),
    }),
  ),
  nextOffset: z.number().int().nullable(),
});

export const JapaneseTotalExplanation = RecordTotal.extend({
  kind: z.literal('jp_record_total'),
  collection: z.enum(['income', 'expenses', 'disposals']),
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
      at: 'taxable' in row ? row.receivedAt : row.paidAt,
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
    ...totalContributors(payload, value, recordContributors(payload, 'income', null), offset),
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
    ...totalContributors(payload, value, recordContributors(payload, collection, category), offset),
  };
}

const disposalAmounts = z.object({
  proceeds: z.string(),
  sellingCosts: z.string(),
  costBasis: z.string(),
  gain: z.string(),
});
const disposalSummary = z.object({
  summary: z.object({ disposals: disposalAmounts.partial().optional() }),
});
const savedDisposal = disposalAmounts.extend({
  disposedAt: z.unknown().optional(),
  id: z.string(),
  asset: z.string(),
});
const savedDisposals = z.object({ disposals: z.array(savedDisposal) });

function* disposalContributors<T extends z.infer<typeof savedDisposal>>(
  rows: T[],
  field: (typeof disposalTotalFields)[number],
  include: (row: T) => boolean = () => true,
) {
  for (const [index, row] of rows.entries()) {
    if (!include(row)) continue;
    yield {
      path: '/disposals/' + index + '/' + field,
      recordId: row.id,
      description: row.asset,
      at: row.disposedAt,
      value: row[field],
    };
  }
}

export function explainJapaneseDisposalTotal(
  payload: unknown,
  reportId: string,
  path: string,
  field: (typeof disposalTotalFields)[number],
  offset: number,
): z.infer<typeof JapaneseTotalExplanation> | null {
  const { reportingCurrency, summary } = savedHeader.parse(payload);
  if (summary.model !== 'jp_miscellaneous_income') return null;
  const value = disposalSummary.parse(payload).summary.disposals?.[field];
  if (value === undefined) return null;
  const rows = savedDisposals.parse(payload).disposals;
  return {
    kind: 'jp_record_total',
    collection: 'disposals',
    reportId,
    path,
    value,
    unit: reportingCurrency,
    ...totalContributors(payload, value, disposalContributors(rows, field), offset),
  };
}

export const UsTermTotalExplanation = RecordTotal.extend({
  kind: z.literal('us_term_total'),
  collection: z.literal('disposals'),
  bucket: z.enum(usTermBuckets),
}).openapi('SavedUsTermTotal');

const usTermHeader = z.object({
  reportingCurrency: z.string(),
  summary: z.object({
    model: z.string(),
    shortTerm: disposalAmounts.partial().optional(),
    longTerm: disposalAmounts.partial().optional(),
  }),
});
const usDisposals = z.object({
  disposals: z.array(savedDisposal.extend({ term: z.enum(['short', 'long']).nullable() })),
});

export function explainUsTermTotal(
  payload: unknown,
  reportId: string,
  path: string,
  bucket: (typeof usTermBuckets)[number],
  field: (typeof disposalTotalFields)[number],
  offset: number,
): z.infer<typeof UsTermTotalExplanation> | null {
  const { summary, reportingCurrency } = usTermHeader.parse(payload);
  const value = summary[bucket]?.[field];
  if (summary.model !== 'us_capital_gains' || value === undefined) return null;
  const rows = usDisposals.parse(payload).disposals;
  const lines = disposalContributors(rows, field, (row) =>
    bucket === 'longTerm' ? row.term === 'long' : row.term !== 'long',
  );
  return {
    kind: 'us_term_total',
    collection: 'disposals',
    bucket,
    reportId,
    path,
    value,
    unit: reportingCurrency,
    ...totalContributors(payload, value, lines, offset),
  };
}
