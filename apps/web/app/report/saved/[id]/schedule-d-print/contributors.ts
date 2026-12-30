import type { Calculation } from '../../../../../lib/api-types';
import type { scheduleReview } from './review';

export type Selection = { group?: string | string[]; offset?: string | string[] };
type Checked = NonNullable<ReturnType<typeof scheduleReview>>;

export const pageSize = 25;

// Call only after validating the full saved worksheet. Bind the box AND stage
// to a visible subtotal, even when a draft and a proposal share a box.
export function contributingRows(
  report: Calculation,
  review: Checked,
  { group, offset }: Selection,
) {
  if (group === undefined && offset === undefined) return undefined;
  if (
    typeof group !== 'string' ||
    (offset !== undefined && (typeof offset !== 'string' || !/^(0|[1-9]\d{0,8})$/.test(offset)))
  )
    return null;
  const start = Number(offset ?? 0);
  const subtotal = [...review.drafts, ...review.proposals, ...review.confirmed].find(
    (row) => row.key === group,
  );
  if (!subtotal || start % pageSize || start >= subtotal.rows) return null;

  const statement = report.reconciliation?.form8949Worksheet;
  const sales = report.unreportedSalesWorksheet;
  const rows =
    'status' in subtotal
      ? (statement?.entries ?? []).flatMap((row) =>
          row.status !== 'needs_review' &&
          row.status === subtotal.status &&
          row.columns.box === subtotal.box
            ? [{ source: row.sourceLine, columns: row.columns }]
            : [],
        )
      : (sales?.entries ?? []).flatMap((row) =>
          row.status === 'draft' && row.columns.box === subtotal.box
            ? [{ source: row.disposalId, columns: row.columns }]
            : [],
        );
  if (rows.length !== subtotal.rows) return null;
  return { subtotal, start, rows: rows.slice(start, start + pageSize) };
}
