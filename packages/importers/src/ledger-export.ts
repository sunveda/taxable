import { csvCell } from './csv-cell';
import type { AssetAmount, LedgerEvent, LedgerEventFilters, ValueInput } from '@svdt/domain';

export interface LedgerExportRow {
  id: string;
  accountName: string;
  importerId: string;
  importId: string;
  occurredAt: string;
  event: LedgerEvent;
}

export const ledgerExportFormat = 'svdt-ledger-v1';
export const ledgerTextEncoding = 'apostrophe-v1';
export const ledgerSelectionFormat = 'svdt-transaction-selection-v1';
/** Project transaction list rows onto the published archive and selection event schema. */
export function ledgerExportEvents(rows: readonly LedgerExportRow[]): LedgerExportRow[] {
  return rows.map(({ id, accountName, importId, importerId, occurredAt, event }) => ({
    id,
    accountName,
    importId,
    importerId,
    occurredAt,
    event,
  }));
}

export function writeLedgerSelection(
  events: readonly LedgerExportRow[],
  filters: LedgerEventFilters,
): string {
  return JSON.stringify({
    format: ledgerSelectionFormat,
    filters,
    events: ledgerExportEvents(events),
  });
}

export const ledgerCsvColumns = [
  'timestamp',
  'type',
  'account',
  'sent_asset',
  'sent_quantity',
  'received_asset',
  'received_quantity',
  'fee_asset',
  'fee_quantity',
  'value',
  'value_currency',
  'to_account',
  'income_type',
  'cost_basis',
  'cost_basis_currency',
  'acquired_at',
  'id',
  'sent_value',
  'sent_value_currency',
  'fee_value',
  'fee_value_currency',
  'source_account',
  'import_id',
  'importer_id',
  'source_ref',
  'ledger_format',
  'text_encoding',
] as const;
type Row = Partial<Record<(typeof ledgerCsvColumns)[number], string>>;

function setValue(
  row: Row,
  key: 'value' | 'sent_value' | 'fee_value' | 'cost_basis',
  v?: ValueInput,
) {
  if (v) {
    row[key] = v.amount;
    row[`${key}_currency`] = v.currency;
  }
}

function setAmount(row: Row, key: 'sent' | 'received' | 'fee', amount: AssetAmount) {
  row[`${key}_asset`] = amount.asset;
  row[`${key}_quantity`] = amount.quantity;
}

function eventRow({ event, importerId, importId, accountName }: LedgerExportRow): Row {
  const row: Row = {
    timestamp: event.timestamp,
    type: event.kind,
    id: event.id,
    account: event.kind === 'transfer' ? event.fromAccountId : event.accountId,
    source_account: accountName,
    import_id: importId,
    importer_id: importerId,
    source_ref: event.sourceRef ?? '',
    ledger_format: ledgerExportFormat,
    text_encoding: ledgerTextEncoding,
  };
  if ('sent' in event) setAmount(row, 'sent', event.sent);
  if ('received' in event) {
    setAmount(row, 'received', event.received);
    setValue(row, 'value', event.received.value);
  }
  if ('fee' in event && event.fee) {
    setAmount(row, 'fee', event.fee);
    setValue(row, event.kind === 'fee' ? 'value' : 'fee_value', event.fee.value);
  }
  switch (event.kind) {
    case 'trade':
      setValue(row, 'sent_value', event.sent.value);
      break;
    case 'transfer':
      row.to_account = event.toAccountId;
      setAmount(row, 'sent', event);
      break;
    case 'external_withdrawal':
      row.type = 'withdrawal';
      setValue(row, 'value', event.sent.value);
      break;
    case 'external_deposit':
      row.type = 'deposit';
      setValue(row, 'cost_basis', event.costBasis);
      if (event.acquiredAt) row.acquired_at = event.acquiredAt;
      break;
    case 'income':
      row.income_type = event.incomeType;
      break;
  }
  return row;
}

export function writeLedgerCsv(events: readonly LedgerExportRow[]): string {
  const lines = [ledgerCsvColumns.join(',')];
  for (const event of events) {
    const row = eventRow(event);
    lines.push(ledgerCsvColumns.map((col) => csvCell(row[col] ?? '')).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
