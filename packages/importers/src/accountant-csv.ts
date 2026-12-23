import type { BrokerStatementLine } from '@svdt/domain';
import { csvCell } from './csv-cell';

const amounts = new Set([
  'amount',
  'quantity',
  'proceeds',
  'sellingCosts',
  'costBasis',
  'gain',
  'value',
  'impactMin',
  'impactMax',
  'engineProceeds',
  'engineBasis',
  'proceedsDifference',
  'basisDifference',
  'adjustment',
  'yearEndQuantity',
  'yearEndCostBasis',
  'remainingQuantity',
  'remainingCostBasis',
  'openingQuantity',
  'openingCost',
  'acquiredQuantity',
  'acquiredCost',
  'poolQuantity',
  'poolCost',
  'unitCost',
  'sentQuantity',
  'receivedQuantity',
  'feeQuantity',
]);

const statementColumns = [
  'sourceLine',
  'kind',
  'asset',
  'quantity',
  'dateSold',
  'proceeds',
  'costBasis',
  'coverage',
  'dateAcquired',
  'saleTransactionId',
  'basisReported',
] as const;

export function accountantTable<T>(rows: readonly T[], columns: readonly (keyof T & string)[]) {
  const lines = [columns.join(',')];
  for (const row of rows) {
    const fields = columns.map((key) => {
      const value = row[key];
      if (value == null) return '';
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (amounts.has(key) && /^-?\d+(?:\.\d+)?$/.test(text)) return text;
      return csvCell(text);
    });
    lines.push(fields.join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function correctionSourceSchedule(
  rows: readonly {
    overrideId: string;
    eventId: string;
    sourceEventId: string;
    sourceRole: string;
  }[],
) {
  return accountantTable(rows, ['overrideId', 'eventId', 'sourceEventId', 'sourceRole']);
}

type CorrectionReport = {
  overrides: readonly {
    overrideId: string;
    eventId: string;
    status: string;
    reason?: string | undefined;
  }[];
  correctionHistory?:
    | readonly {
        id: string;
        action: { type: string; overrideId?: string | undefined };
        author: string;
        createdAt: string;
        note?: string | undefined;
      }[]
    | undefined;
};

export function correctionSchedule({ overrides, correctionHistory }: CorrectionReport) {
  const corrections = new Map(correctionHistory?.map((entry) => [entry.id, entry]));
  const correctionRows = overrides.map((outcome) => {
    const entry = corrections.get(outcome.overrideId);
    return {
      ...outcome,
      evidenceStatus: entry
        ? 'recorded'
        : correctionHistory
          ? 'outside_report_scope'
          : 'unrecorded',
      actionType: entry?.action.type,
      actionDetails: entry?.action,
      revokesOverrideId: entry?.action.type === 'revoke' ? entry.action.overrideId : undefined,
      author: entry?.author,
      createdAt: entry?.createdAt,
      note: entry?.note,
    };
  });
  return accountantTable(correctionRows, [
    'overrideId',
    'eventId',
    'status',
    'reason',
    'evidenceStatus',
    'actionType',
    'actionDetails',
    'revokesOverrideId',
    'author',
    'createdAt',
    'note',
  ]);
}

export function brokerStatementHistory(
  rows: readonly { id: string; sha256: string; replacedBy: string | null }[],
) {
  return accountantTable(rows, ['id', 'sha256', 'replacedBy']);
}

type ScheduleLine = Omit<BrokerStatementLine, 'saleTransactionId'> & {
  saleTransactionId?: string | undefined;
};
type ScheduleSource = { id: string; lines: readonly ScheduleLine[] };

/** Reproduce the normalized CSV in the accountant ZIP, including its original column and row order. */
export function brokerSourceSchedule(source: ScheduleSource | readonly ScheduleSource[]) {
  if ('lines' in source) return accountantTable(source.lines, statementColumns);
  return accountantTable(
    source.flatMap((statement) =>
      statement.lines.map((line) => ({ ...line, statementId: statement.id })),
    ),
    ['statementId', ...statementColumns],
  );
}
