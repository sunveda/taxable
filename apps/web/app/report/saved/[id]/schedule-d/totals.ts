import { dec } from '@svdt/domain';
import type { FormPage } from '../form-8949/plan';
import { scheduleLine } from '../schedule-d-print/review';

type Line = (typeof scheduleLine)[FormPage['box']];
export type ScheduleRows = Map<Line, FormPage['totals']>;

// Carry the actual rounded Form 8949 page totals. A continuation page
// contributes to the same line. Never derive this transfer from ledger gains.
export function scheduleTotals(pages: FormPage[]): ScheduleRows | null {
  const rows: ScheduleRows = new Map();
  for (const { box, totals } of pages) {
    const line = scheduleLine[box];
    const previous = rows.get(line);
    const add = (field: keyof typeof totals) =>
      dec(previous?.[field] ?? '0')
        .plus(totals[field])
        .toFixed(2);
    rows.set(line, { proceeds: add('proceeds'), costBasis: add('costBasis'), gain: add('gain') });
  }
  // The printed fields are 71 points wide. Never clip an oversized total.
  for (const row of rows.values()) {
    if (Object.values(row).some((value) => value.length > 15)) return null;
    if (!dec(row.proceeds).minus(row.costBasis).eq(row.gain)) return null;
  }
  return rows.size ? rows : null;
}
