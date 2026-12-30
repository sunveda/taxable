import { dec } from '@svdt/domain';
import type { Calculation } from '../../../../../lib/api-types';
import { groupRows, validWorksheetDates } from '../schedule-d-print/contributors';
import type { scheduleReview } from '../schedule-d-print/review';

type Checked = NonNullable<ReturnType<typeof scheduleReview>>;
type Box = (Checked['drafts'][number] | Checked['confirmed'][number])['box'];
type Line = NonNullable<ReturnType<typeof groupRows>>['rows'][number]['columns'];
type Amounts = Pick<Line, 'proceeds' | 'costBasis' | 'gain'>;
export type FormPage = { box: Box; lines: Line[]; totals: Amounts };
export type FormPlan =
  { pages: FormPage[] } | { reason: 'issues' | 'corrections' | 'incomplete' | 'layout' };

const fits = (row: Amounts) =>
  [row.proceeds, row.costBasis, row.gain].every(
    (amount) => /^-?\d+\.\d{2}$/.test(amount) && amount.length <= 14,
  );

// Only a complete assignment qualifies. A grouped broker line can cover
// multiple disposals, and an account's "reported" row is not a second sale.
export function formPlan(report: Calculation, review: Checked): FormPlan {
  if (report.issues.length) return { reason: 'issues' };
  if (review.proposals.length) return { reason: 'corrections' };
  const account = report.unreportedSalesWorksheet;
  if (
    review.unresolved ||
    account?.entries.some((row) => row.status !== 'draft' && row.status !== 'reported')
  )
    return { reason: 'incomplete' };
  const remaining = new Set(report.disposals.map((d) => d.id));
  for (const line of report.reconciliation?.lines ?? []) {
    for (const id of line.disposalIds) if (!remaining.delete(id)) return { reason: 'incomplete' };
  }
  for (const row of account?.entries ?? []) {
    if (row.status === 'draft' && !remaining.delete(row.disposalId))
      return { reason: 'incomplete' };
  }
  if (remaining.size) return { reason: 'incomplete' };

  const pages: FormPage[] = [];
  const groups = [...review.drafts, ...review.confirmed].sort((a, b) =>
    a.box < b.box ? -1 : a.box > b.box ? 1 : 0,
  );
  for (const subtotal of groups) {
    const group = groupRows(report, review, subtotal.key);
    if (!group) return { reason: 'incomplete' };
    // The pinned 2025 layout has eleven lines per page and one box per sheet.
    for (let i = 0; i < group.rows.length; i += 11) {
      const lines = group.rows.slice(i, i + 11).map((r) => r.columns);
      if (
        lines.some(
          (c) =>
            !validWorksheetDates(c) ||
            typeof c.description !== 'string' ||
            !c.description.trim() ||
            !/^[ -~]{1,60}$/.test(c.description) ||
            !fits(c) ||
            c.costBasis.startsWith('-') ||
            c.proceeds.startsWith('-') ||
            c.adjustment !== null ||
            c.adjustmentCode !== null,
        )
      )
        return { reason: 'layout' };
      function sum(key: keyof Amounts) {
        return lines.reduce((total, line) => total.plus(line[key]), dec('0')).toFixed(2);
      }
      const totals = { proceeds: sum('proceeds'), costBasis: sum('costBasis'), gain: sum('gain') };
      if (!fits(totals)) return { reason: 'layout' };
      pages.push({ box: subtotal.box, lines, totals });
    }
  }
  return pages.length ? { pages } : { reason: 'incomplete' };
}
