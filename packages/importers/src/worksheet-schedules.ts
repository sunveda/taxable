import { accountantTable } from './accountant-csv';

type Columns = {
  description: string;
  dateAcquired: string;
  dateSold: string;
  proceeds: string;
  costBasis: string;
  gain: string;
  adjustmentCode: 'B' | null;
  adjustment: string | null;
};
type StatementWorksheet = {
  status: 'available' | 'unsupported_year';
  entries: readonly ({ sourceLine: number } & (
    | { status: 'needs_review'; reason: string }
    | {
        status: 'draft' | 'verify_basis_correction';
        columns: Columns & { box: 'G' | 'H' | 'J' | 'K' };
      }
  ))[];
};
type SalesWorksheet = {
  accountName: string;
  entries: readonly ({ disposalId: string } & (
    | { status: 'reported' | 'awaiting_confirmation' }
    | { status: 'needs_review'; reason: string }
    | { status: 'draft'; columns: Columns & { box: 'I' | 'L' } }
  ))[];
};

// Sum the displayed draft columns independently, without rounding again or
// reconstructing a reported gain from the proceeds and basis columns.
function cents(amount: string) {
  if (typeof amount !== 'string' || !/^-?[0-9]+(?:\.[0-9]{1,2})?$/.test(amount)) return null;
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(2, '0'));
}

function usd(amount: bigint) {
  const digits = (amount < 0n ? -amount : amount).toString().padStart(3, '0');
  return (amount < 0n ? '-' : '') + digits.slice(0, -2) + '.' + digits.slice(-2);
}

type Totals = ReturnType<typeof empty>;
function empty() {
  return { rows: 0, proceeds: 0n, costBasis: 0n, gain: 0n, adjustment: 0n };
}

function add(
  group: Totals,
  columns: { proceeds: string; costBasis: string; gain: string },
  adjustment = 0n,
) {
  const proceeds = cents(columns.proceeds),
    basis = cents(columns.costBasis),
    gain = cents(columns.gain);
  if (proceeds === null || basis === null || gain === null) return false;
  group.rows++;
  group.proceeds += proceeds;
  group.costBasis += basis;
  group.gain += gain;
  group.adjustment += adjustment;
  return true;
}

function amounts({ rows, proceeds, costBasis, gain }: Totals) {
  return { rows, proceeds: usd(proceeds), costBasis: usd(costBasis), gain: usd(gain) };
}

export function draftBoxTotals(entries: SalesWorksheet['entries']) {
  const groups = { I: empty(), L: empty() };
  for (const entry of entries) {
    if (entry.status !== 'draft') continue;
    const c = entry.columns;
    if (!c || (c.box !== 'I' && c.box !== 'L') || !add(groups[c.box], c)) return null;
  }
  return (['I', 'L'] as const).flatMap((box) =>
    groups[box].rows ? [{ box, ...amounts(groups[box]) }] : [],
  );
}

// Statement corrections are conditional. Never blend them with ordinary drafts,
// even in the same box. Keep explicit zero adjustments distinct from blank ones.
const boxes = ['G', 'H', 'J', 'K'] as const;
const stages = ['draft', 'verify_basis_correction'] as const;
export function statementBoxTotals(worksheet: StatementWorksheet | undefined) {
  if (worksheet?.status !== 'available') return [];
  const groups = new Map<string, Totals>();
  for (const row of worksheet.entries) {
    if (row.status === 'needs_review') continue;
    const c = row.columns;
    if (!c || !boxes.includes(c.box) || !stages.includes(row.status)) return null;
    const correction = row.status === 'verify_basis_correction';
    if (c.adjustmentCode !== (correction ? 'B' : null) || (!correction && c.adjustment !== null))
      return null;
    const adjustment = correction ? cents(c.adjustment ?? '') : 0n;
    const key = row.status + c.box;
    const group = groups.get(key) ?? empty();
    if (adjustment === null || !add(group, c, adjustment)) return null;
    groups.set(key, group);
  }
  return stages.flatMap((status) =>
    boxes.flatMap((box) => {
      const group = groups.get(status + box);
      return group
        ? [
            {
              status,
              box,
              ...amounts(group),
              adjustment: status === 'draft' ? null : usd(group.adjustment),
            },
          ]
        : [];
    }),
  );
}

export const worksheetFiles = [
  'draft-8949-worksheet.csv',
  'draft-8949-subtotals.csv',
  'unreported-sales-worksheet.csv',
  'unreported-draft-totals.csv',
] as const;
export type WorksheetFile = (typeof worksheetFiles)[number];

const fields = [
  'status',
  'reason',
  'box',
  'description',
  'dateAcquired',
  'dateSold',
  'proceeds',
  'costBasis',
  'adjustmentCode',
  'adjustment',
  'gain',
] as const;
function values(row: StatementWorksheet['entries'][number] | SalesWorksheet['entries'][number]) {
  const c =
    'columns' in row && (row.status === 'draft' || row.status === 'verify_basis_correction')
      ? row.columns
      : undefined;
  return {
    status: row.status,
    reason: row.status === 'needs_review' ? row.reason : null,
    box: c?.box,
    description: c?.description,
    dateAcquired: c?.dateAcquired,
    dateSold: c?.dateSold,
    proceeds: c?.proceeds,
    costBasis: c?.costBasis,
    adjustmentCode: c?.adjustmentCode,
    adjustment: c?.adjustment,
    gain: c?.gain,
  };
}

/** One byte format for the browser's ZIP and the offline report checker. */
export function worksheetSchedules(report: {
  reconciliation?:
    { statementId: string; form8949Worksheet?: StatementWorksheet | undefined } | undefined;
  unreportedSalesWorksheet?: SalesWorksheet | undefined;
}) {
  const files: Partial<Record<WorksheetFile, string>> = {};
  const comparison = report.reconciliation;
  const worksheet = comparison?.form8949Worksheet;
  const unreported = report.unreportedSalesWorksheet;
  const subtotals = statementBoxTotals(worksheet);
  const totals = unreported ? draftBoxTotals(unreported.entries) : [];
  if (comparison && worksheet?.status === 'available') {
    files['draft-8949-worksheet.csv'] = accountantTable(
      worksheet.entries.map((row) => ({ sourceLine: row.sourceLine, ...values(row) })),
      ['sourceLine', ...fields],
    );
    if (subtotals?.length)
      files['draft-8949-subtotals.csv'] = accountantTable(
        subtotals.map((row) => ({ statementId: comparison.statementId, ...row })),
        ['statementId', 'status', 'box', 'rows', 'proceeds', 'costBasis', 'adjustment', 'gain'],
      );
  }
  if (unreported) {
    files['unreported-sales-worksheet.csv'] = accountantTable(
      unreported.entries.map((row) => ({
        accountName: unreported.accountName,
        disposalId: row.disposalId,
        ...values(row),
      })),
      ['accountName', 'disposalId', ...fields],
    );
    if (totals?.length)
      files['unreported-draft-totals.csv'] = accountantTable(
        totals.map((row) => ({ accountName: unreported.accountName, ...row })),
        ['accountName', 'box', 'rows', 'proceeds', 'costBasis', 'gain'],
      );
  }
  return { files, complete: subtotals !== null && totals !== null };
}
