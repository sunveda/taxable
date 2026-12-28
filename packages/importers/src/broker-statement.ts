import type { BrokerStatementLine } from '@svdt/domain';
import { parseCsvRecords } from './csv';

const required = [
  'kind',
  'asset',
  'quantity',
  'date_sold',
  'proceeds_usd',
  'basis_usd',
  'coverage',
];
const optional = ['date_acquired', 'basis_reported', 'sale_transaction_id'];
const unsigned = /^\d+(?:\.\d+)?$/;
const signed = /^-?\d+(?:\.\d+)?$/;

export type StatementIssueCode =
  | 'columns'
  | 'row_count'
  | 'fields'
  | 'sale_transaction_id'
  | 'kind'
  | 'asset'
  | 'quantity'
  | 'date_sold'
  | 'date_acquired'
  | 'proceeds_usd'
  | 'basis_usd'
  | 'coverage'
  | 'basis_reported';

export class BrokerStatementError extends Error {
  constructor(
    readonly line: number,
    message: string,
    readonly code: StatementIssueCode,
  ) {
    super(message);
    this.name = 'BrokerStatementError';
  }
}

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function statementReader(text: string, taxYear: number) {
  const [header, ...records] = parseCsvRecords(text, { strictQuotes: true });
  const names = header?.fields.map((field) => field.trim()) ?? [];
  const index = new Map(names.map((name, i) => [name, i]));
  if (
    !header ||
    names.length !== index.size ||
    !required.every((name) => index.has(name)) ||
    names.some((name) => !required.includes(name) && !optional.includes(name))
  ) {
    throw new BrokerStatementError(
      header?.line ?? 1,
      `Expected unique columns: ${required.join(', ')}. Optional: ${optional.join(', ')}.`,
      'columns',
    );
  }
  if (!records.length || records.length > 1000) {
    throw new BrokerStatementError(
      header.line,
      'Include between 1 and 1,000 statement rows.',
      'row_count',
    );
  }
  function read({ line, fields }: (typeof records)[number]): BrokerStatementLine {
    if (fields.length !== names.length)
      throw new BrokerStatementError(line, 'Unexpected number of fields.', 'fields');
    const cell = (name: string) => fields[index.get(name) ?? -1]?.trim() ?? '';
    const kind = cell('kind');
    const asset = cell('asset');
    const quantity = cell('quantity');
    const dateSold = cell('date_sold');
    const proceeds = cell('proceeds_usd');
    const costBasis = cell('basis_usd');
    const coverage = cell('coverage');
    const dateAcquired = cell('date_acquired');
    const saleTransactionId = cell('sale_transaction_id');
    if (saleTransactionId.length > 256 || /\p{Cc}/u.test(saleTransactionId))
      throw new BrokerStatementError(line, 'Invalid sale transaction ID.', 'sale_transaction_id');
    const basisReported = cell('basis_reported');
    if (kind !== 'sale' && kind !== 'aggregate')
      throw new BrokerStatementError(line, 'Use sale or aggregate for kind.', 'kind');
    if (!asset || asset.length > 128 || /\p{Cc}/u.test(asset))
      throw new BrokerStatementError(line, 'Invalid asset identifier.', 'asset');
    if (quantity.length > 80 || !unsigned.test(quantity) || !/[1-9]/.test(quantity))
      throw new BrokerStatementError(line, 'Quantity must be a positive decimal.', 'quantity');
    if (
      (kind === 'sale' || dateSold) &&
      (!calendarDate(dateSold) || Number(dateSold.slice(0, 4)) !== taxYear)
    ) {
      throw new BrokerStatementError(
        line,
        'Use a valid sale date in the selected tax year (YYYY-MM-DD).',
        'date_sold',
      );
    }
    if (
      dateAcquired &&
      (!calendarDate(dateAcquired) || dateAcquired > (dateSold || `${taxYear}-12-31`))
    )
      throw new BrokerStatementError(
        line,
        'The acquisition date must be valid and on or before the sale date or the end of the statement year.',
        'date_acquired',
      );
    const invalidProceeds = proceeds.length > 80 || !signed.test(proceeds);
    if (invalidProceeds || (costBasis && (costBasis.length > 80 || !unsigned.test(costBasis)))) {
      throw new BrokerStatementError(
        line,
        'Use decimal USD amounts. Leave an unreported basis blank.',
        invalidProceeds ? 'proceeds_usd' : 'basis_usd',
      );
    }
    if (coverage !== 'covered' && coverage !== 'noncovered' && coverage !== 'unknown')
      throw new BrokerStatementError(
        line,
        'Coverage must be covered, noncovered or unknown.',
        'coverage',
      );
    if (basisReported && basisReported !== 'yes' && basisReported !== 'no')
      throw new BrokerStatementError(
        line,
        'Use yes, no, or blank for basis_reported.',
        'basis_reported',
      );
    return {
      sourceLine: line,
      kind,
      asset,
      quantity,
      dateSold: dateSold || null,
      proceeds,
      costBasis: costBasis || null,
      coverage,
      dateAcquired: dateAcquired || null,
      ...(saleTransactionId ? { saleTransactionId } : {}),
      basisReported: basisReported ? basisReported === 'yes' : null,
    };
  }
  return { records, read };
}

/** Parses one account and tax year's normalized statement, all or nothing. */
export function parseBrokerStatement(text: string, taxYear: number): BrokerStatementLine[] {
  const { records, read } = statementReader(text, taxYear);
  return records.map(read);
}

/** Structural errors stop the check. A row error never yields a partial statement. */
export function inspectBrokerStatement(text: string, taxYear: number) {
  const { records, read } = statementReader(text, taxYear);
  const issues: { code: StatementIssueCode; line: number }[] = [];
  const lines: BrokerStatementLine[] = [];
  for (const record of records) {
    try {
      lines.push(read(record));
    } catch (error) {
      if (!(error instanceof BrokerStatementError)) throw error;
      issues.push({ code: error.code, line: error.line });
    }
  }
  return issues.length ? { ok: false as const, issues } : { ok: true as const, lines };
}

/** Reparse all rows in file order, preserving exact decimal strings and physical source lines. */
export function checkBrokerStatementRows(
  snapshot: { taxYear: number; lineCount: number; lines: readonly unknown[] },
  text: string,
  equal: (stored: readonly unknown[], parsed: BrokerStatementLine[]) => boolean,
) {
  const lines = parseBrokerStatement(text, snapshot.taxYear);
  if (snapshot.lineCount !== lines.length || !equal(snapshot.lines, lines))
    throw new Error('Normalized broker statement rows differ from the original CSV.');
  return lines.length;
}
