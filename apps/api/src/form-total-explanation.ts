import { z } from '@hono/zod-openapi';
import { totalContributors, totalScopeFields } from './total-contributors';
import type { selectFormTotal } from '@svdt/tax-engine/figure-path';

export const FormTotalExplanation = z
  .object({
    kind: z.literal('form8949_total'),
    ...totalScopeFields,
    reportId: z.string(),
    path: z.string(),
    value: z.string(),
    unit: z.string(),
    part: z.enum(['I', 'II']),
    lineSum: z.string(),
    matchesRecordedLines: z.boolean(),
    offset: z.number().int().nonnegative(),
    totalLines: z.number().int().nonnegative(),
    lines: z.array(
      z.object({
        path: z.string(),
        disposalId: z.string(),
        description: z.string(),
        date: z.iso.date().optional(),
        value: z.string(),
      }),
    ),
    nextOffset: z.number().int().nullable(),
  })
  .openapi('SavedForm8949Total');

const formAmounts = z.object({ proceeds: z.string(), costBasis: z.string(), gain: z.string() });
const savedForm = z.object({
  reportingCurrency: z.string(),
  summary: z.object({
    form8949Totals: z.object({ partI: formAmounts, partII: formAmounts }).optional(),
    form8949: z
      .array(
        formAmounts.extend({
          part: z.enum(['I', 'II']),
          dateSold: z.unknown().optional(),
          description: z.string(),
          disposalId: z.string(),
        }),
      )
      .optional(),
  }),
});

export function explainFormTotal(
  payload: unknown,
  reportId: string,
  path: string,
  target: NonNullable<ReturnType<typeof selectFormTotal>>,
  offset: number,
): z.infer<typeof FormTotalExplanation> | null {
  const { summary, reportingCurrency } = savedForm.parse(payload);
  if (!summary.form8949Totals) return null;
  if (!summary.form8949) throw new Error('Missing archived Form 8949 lines');
  const value = summary.form8949Totals[target.part][target.field];
  const part = target.part === 'partI' ? 'I' : 'II';
  const rows = summary.form8949;
  function* contributors() {
    for (const [index, line] of rows.entries()) {
      if (line.part === part)
        yield {
          path: '/summary/form8949/' + index + '/' + target.field,
          disposalId: line.disposalId,
          description: line.description,
          dateSold: line.dateSold,
          value: line[target.field],
        };
    }
  }
  return {
    kind: 'form8949_total',
    reportId,
    path,
    value,
    unit: reportingCurrency,
    part,
    ...totalContributors(payload, value, contributors(), offset),
  };
}
