import { z } from '@hono/zod-openapi';
import { dec, ZERO } from '@svdt/domain';
import type { selectFormTotal } from '@svdt/tax-engine/figure-path';

export const FormTotalExplanation = z
  .object({
    kind: z.literal('form8949_total'),
    reportId: z.string(),
    path: z.string(),
    value: z.string(),
    unit: z.string(),
    part: z.enum(['I', 'II']),
    lineSum: z.string(),
    matchesRecordedLines: z.boolean(),
    totalLines: z.number().int(),
    lines: z.array(
      z.object({
        path: z.string(),
        disposalId: z.string(),
        description: z.string(),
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
  const lines: z.infer<typeof FormTotalExplanation>['lines'] = [];
  let totalLines = 0;
  let lineSum = ZERO;
  for (const [index, line] of summary.form8949.entries()) {
    if (line.part !== part) continue;
    const amount = line[target.field];
    if (totalLines >= offset && lines.length < 50)
      lines.push({
        path: '/summary/form8949/' + index + '/' + target.field,
        disposalId: line.disposalId,
        description: line.description,
        value: amount,
      });
    totalLines++;
    lineSum = lineSum.plus(dec(amount));
  }
  return {
    kind: 'form8949_total',
    reportId,
    path,
    value,
    unit: reportingCurrency,
    part,
    lineSum: lineSum.toFixed(),
    matchesRecordedLines: lineSum.eq(dec(value)),
    totalLines,
    lines,
    nextOffset: offset + lines.length < totalLines ? offset + lines.length : null,
  };
}
