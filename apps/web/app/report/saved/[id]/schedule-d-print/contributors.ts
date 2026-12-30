import type { Calculation } from '../../../../../lib/api-types';
import type { scheduleReview } from './review';

export type Selection = {
  group?: string | string[];
  offset?: string | string[];
  sale?: string | string[];
  excludedSale?: string | string[];
  statementLine?: string | string[];
  printGroup?: string | string[];
};
type Checked = NonNullable<ReturnType<typeof scheduleReview>>;

function calendarDay(day: string) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

export function validWorksheetDates(c: { dateAcquired: string; dateSold: string }) {
  return (
    calendarDay(c.dateSold) &&
    c.dateSold.startsWith('2025-') &&
    (c.dateAcquired === 'VARIOUS' || (calendarDay(c.dateAcquired) && c.dateAcquired <= c.dateSold))
  );
}

export const pageSize = 25;

export function pageStart(offset: Selection['offset']) {
  if (offset === undefined) return 0;
  if (typeof offset !== 'string' || !/^(0|[1-9]\d{0,8})$/.test(offset)) return null;
  const start = Number(offset);
  return start % pageSize === 0 ? start : null;
}

// A disposal may belong to a grouped statement line. Locate the entry using
// the saved assignment, never its position in the filtered subtotal list.
function saleSource(report: Calculation, sale: string) {
  if (!/^(0|[1-9]\d{0,8})$/.test(sale)) return null;
  const id = report.disposals[Number(sale)]?.id;
  if (!id) return null;
  const account = report.unreportedSalesWorksheet?.entries.find((r) => r.disposalId === id);
  if (account?.status === 'draft') return { group: 'confirmed-' + account.columns.box, source: id };
  const broker = report.reconciliation;
  if (!broker) return null;
  const lines = new Set(
    broker.lines.filter((r) => r.disposalIds.includes(id)).map((r) => r.sourceLine),
  );
  const entry = broker.form8949Worksheet?.entries.find(
    (r) => r.status !== 'needs_review' && lines.has(r.sourceLine),
  );
  if (!entry || entry.status === 'needs_review') return null;
  return {
    group: (entry.status === 'draft' ? 'draft-' : 'correction-') + entry.columns.box,
    source: entry.sourceLine,
  };
}

// Both the paged browser and full printout use the same saved, checked group.
export function groupRows(report: Calculation, review: Checked, group: string) {
  const subtotal = [...review.drafts, ...review.proposals, ...review.confirmed].find(
    (row) => row.key === group,
  );
  if (!subtotal) return null;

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
  return { subtotal, rows };
}

// Call only after validating the full saved worksheet. Bind the box AND stage
// to a visible subtotal, even when a draft and a proposal share a box.
export function contributingRows(
  report: Calculation,
  review: Checked,
  { group, offset, sale }: Selection,
) {
  if (group === undefined && offset === undefined && sale === undefined) return undefined;
  const origin = typeof sale === 'string' ? saleSource(report, sale) : null;
  if (sale !== undefined) {
    if (group !== undefined || offset !== undefined || !origin) return null;
    group = origin.group;
  }
  const requestedStart = pageStart(offset);
  if (typeof group !== 'string' || requestedStart === null) return null;
  const selected = groupRows(report, review, group);
  if (!selected) return null;
  const { subtotal, rows } = selected;
  const start = origin
    ? Math.floor(rows.findIndex((row) => row.source === origin.source) / pageSize) * pageSize
    : requestedStart;
  if (start < 0 || start >= subtotal.rows) return null;
  const index = new Map(report.disposals.map((d, i) => [d.id, i]));
  const lines = new Map(report.reconciliation?.lines.map((r) => [r.sourceLine, r.disposalIds]));
  const visible = rows.slice(start, start + pageSize).map((row) => {
    const ids = typeof row.source === 'number' ? lines.get(row.source)! : [row.source];
    return { ...row, indices: ids.map((id) => index.get(id)!) };
  });
  return { subtotal, start, rows: visible };
}
