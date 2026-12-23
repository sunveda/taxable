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

type LotAmounts = { quantity: string; costBasis: string };
type LotReport = {
  specificIdentifications?:
    | readonly {
        eventId: string;
        accountId: string;
        asset: string;
        reference: string;
        lots: readonly { lotId: string; quantity: string }[];
      }[]
    | undefined;
  holdings: readonly (LotAmounts & { accountId: string | null; asset: string; method: string })[];
  lots: readonly (LotAmounts & {
    id: string;
    eventId: string | null;
    parentLotId: string | null;
    accountId: string;
    asset: string;
    acquiredAt: string;
    origin: string;
    ruleRefs: readonly string[];
    yearEnd?:
      | (LotAmounts & {
          reductions?:
            | readonly (LotAmounts & {
                eventId: string | null;
                timestamp: string;
                kind: string;
                remainingQuantity: string;
                remainingCostBasis: string;
              })[]
            | undefined;
        })
      | undefined;
  })[];
};
const originalLotColumns = [
  'id',
  'eventId',
  'parentLotId',
  'accountId',
  'asset',
  'acquiredAt',
  'origin',
  'quantity',
  'costBasis',
  'ruleRefs',
] as const;

/** Byte-for-byte schedule format shared by the ZIP writer and offline review. */
export function lotSchedules({ holdings, lots, specificIdentifications }: LotReport) {
  const identified = specificIdentifications?.flatMap(({ lots, ...trade }) =>
    lots.map((lot) => ({ ...trade, ...lot })),
  );
  const uses = lots.flatMap((lot) =>
    (lot.yearEnd?.reductions ?? []).map((use) => ({
      ...use,
      lotId: lot.id,
      accountId: lot.accountId,
      asset: lot.asset,
    })),
  );
  return {
    holdings: accountantTable(holdings, ['asset', 'accountId', 'method', 'quantity', 'costBasis']),
    lots: accountantTable(
      lots.map((lot) => ({
        ...lot,
        yearEndQuantity: lot.yearEnd?.quantity,
        yearEndCostBasis: lot.yearEnd?.costBasis,
      })),
      [...originalLotColumns, 'yearEndQuantity', 'yearEndCostBasis'],
    ),
    reductions: uses.length
      ? accountantTable(uses, [
          'lotId',
          'accountId',
          'asset',
          'eventId',
          'timestamp',
          'kind',
          'quantity',
          'costBasis',
          'remainingQuantity',
          'remainingCostBasis',
        ])
      : null,
    reductionsCount: uses.length,
    identifications: identified?.length
      ? accountantTable(identified, [
          'eventId',
          'accountId',
          'asset',
          'lotId',
          'quantity',
          'reference',
        ])
      : null,
    identificationsCount: identified?.length ?? 0,
  };
}

/** Packages generated before year-end balances were recorded used ten columns. */
export function originalLotSchedule(lots: LotReport['lots']) {
  return accountantTable(lots, originalLotColumns);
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
