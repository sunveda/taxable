import { contributorPageSize } from '@svdt/tax-engine/figure-path';
import { z } from '@hono/zod-openapi';
import { dec, ZERO, localDate, formatLocalDate, isTimeZone } from '@svdt/domain';

export const totalScopeFields = {
  taxYear: z.number().int().min(1000).max(9999).optional(),
  jurisdiction: z.enum(['us', 'jp']).optional(),
  timeZone: z.string().optional(),
};
export const savedZone = z.string().min(1).max(128).refine(isTimeZone).optional().catch(undefined);

const scope = z.object({
  taxYear: totalScopeFields.taxYear.catch(undefined),
  rulePack: z.object({ id: totalScopeFields.jurisdiction }).optional().catch(undefined),
  timeZone: savedZone,
});
const instant = z.iso.datetime({ offset: true });

function contributorDate(at: unknown, timeZone: string | undefined, dateSold: unknown) {
  if (dateSold !== undefined) return z.iso.date().safeParse(dateSold).data;
  const timestamp = instant.safeParse(at).data;
  if (!timestamp || !timeZone || !Number.isFinite(Date.parse(timestamp))) return;
  return z.iso.date().safeParse(formatLocalDate(localDate(timestamp, timeZone))).data;
}

export function totalContributors<T extends { value: string; at?: unknown; dateSold?: unknown }>(
  payload: unknown,
  recorded: string,
  contributors: Iterable<T>,
  offset: number,
) {
  const lines: T[] = [];
  let totalLines = 0;
  let sum = ZERO;
  for (const line of contributors) {
    if (totalLines >= offset && lines.length < contributorPageSize) lines.push(line);
    sum = sum.plus(dec(line.value));
    totalLines++;
  }
  const { taxYear, rulePack, timeZone } = scope.parse(payload);
  return {
    ...(taxYear !== undefined && { taxYear }),
    ...(timeZone && { timeZone }),
    ...(rulePack?.id && { jurisdiction: rulePack.id }),
    lineSum: sum.toFixed(),
    matchesRecordedLines: sum.eq(dec(recorded)),
    offset,
    totalLines,
    lines: lines.map(({ at, dateSold, ...line }) => {
      const date = contributorDate(at, timeZone, dateSold);
      return { ...line, ...(date && { date }) };
    }),
    nextOffset: offset + lines.length < totalLines ? offset + lines.length : null,
  };
}
