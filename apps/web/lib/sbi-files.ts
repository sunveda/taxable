import {
  CsvInputError,
  decodeText,
  parseCsvRecords,
  findImporterHeaderIndex,
  sbiTradeReport,
} from '@svdt/importers';
import { maxImportBytes } from './upload-limits';

export type SbiColumns = { trades: number; cash: number };
type Occurrence = { line: number; count: number };
type ColumnIndex = { byValue: Map<string, Occurrence>; blank: number; repeated: number };
type MatchSummary = { distinct: number; blank: number; repeated: number };
type Overlap = {
  trades: MatchSummary;
  cash: MatchSummary;
  shared: number;
  csv?: Blob;
  examples: { trades: Occurrence; cash: Occurrence }[];
};

export type SbiCheck =
  | { issue: 'pair' | 'archive' | 'size' | 'duplicate' | 'failed' | 'column' }
  | {
      issue: 'encoding' | 'header' | 'quotes' | 'width' | 'empty';
      part: 'trades' | 'cash';
      line?: number;
    }
  | {
      issue: null;
      trades: Shape;
      cash: Shape;
      overlap?: Overlap;
      execution?: { index: number; importerId: string };
    };

type Shape = { encoding: 'utf-8' | 'shift_jis'; columns: number; rows: number };

// The names identify candidate files only. No verified provider column mapping yet.
const trades = /^TRADE_RECORD_LIST(?:_[^/\\\r\n]+)?\.csv$/i;
const cash = /^CASHFLOW(?:_[^/\\\r\n]+)?\.csv$/i;

function summarize(index: ColumnIndex): MatchSummary {
  return { distinct: index.byValue.size, blank: index.blank, repeated: index.repeated };
}

function compare(trades: ColumnIndex, cash: ColumnIndex, columns: SbiColumns): Overlap {
  // The worker exports positions only. Batch the lines so large pairs do not
  // create a Blob part or a structured-clone object for every matching key.
  const parts = [
    'trade_column,trade_first_line,trade_rows,cash_column,cash_first_line,cash_rows\r\n',
  ];
  let batch = '';
  const examples: Overlap['examples'] = [];
  let shared = 0;
  for (const [value, first] of trades.byValue) {
    const second = cash.byValue.get(value);
    if (!second) continue;
    shared++;
    batch +=
      [columns.trades, first.line, first.count, columns.cash, second.line, second.count].join(',') +
      '\r\n';
    if (batch.length >= 65536) {
      parts.push(batch);
      batch = '';
    }
    if (examples.length < 5) examples.push({ trades: first, cash: second });
  }
  return {
    trades: summarize(trades),
    cash: summarize(cash),
    shared,
    examples,
    ...(shared ? { csv: new Blob([...parts, batch], { type: 'text/csv;charset=utf-8' }) } : {}),
  };
}

function inspect(
  bytes: Uint8Array,
  part: 'trades' | 'cash',
  column?: number,
): { shape: Shape; index?: ColumnIndex; importerId?: string } | Exclude<SbiCheck, { issue: null }> {
  const { text, encoding } = decodeText(bytes);
  if (text.includes('\0') || text.includes('\uFFFD')) return { issue: 'encoding', part };
  try {
    const [header, ...rows] = parseCsvRecords(text, { strictQuotes: true });
    if (!header) return { issue: 'empty', part };
    const keys = header.fields.map((h) => h.normalize('NFKC').trim().toLowerCase());
    if (
      keys.length < 2 ||
      keys.length > 64 ||
      keys.some((k) => !k || k.length > 120 || /[\p{Cc}\p{Cf}]/u.test(k)) ||
      new Set(keys).size !== keys.length
    )
      return { issue: 'header', part, line: header.line };
    const mismatch = rows.find((r) => r.fields.length !== keys.length);
    if (mismatch) return { issue: 'width', part, line: mismatch.line };
    const shape = { encoding, columns: keys.length, rows: rows.length };
    const checked =
      part === 'trades' && rows.length && findImporterHeaderIndex([header], sbiTradeReport) === 0
        ? { shape, importerId: sbiTradeReport.id }
        : { shape };
    if (column === undefined) return checked;
    if (!Number.isInteger(column) || column < 1 || column > keys.length) return { issue: 'column' };
    const index: ColumnIndex = { byValue: new Map(), blank: 0, repeated: 0 };
    for (const row of rows) {
      const value = row.fields[column - 1]!;
      // Exclude whitespace-only cells, but preserve meaningful spaces and leading zeros.
      if (!value.trim()) {
        index.blank++;
        continue;
      }
      const seen = index.byValue.get(value);
      if (!seen) index.byValue.set(value, { line: row.line, count: 1 });
      else if (++seen.count === 2) index.repeated++;
    }
    return { ...checked, index };
  } catch (error) {
    if (error instanceof CsvInputError) return { issue: 'quotes', part, line: error.line };
    throw error;
  }
}

export async function checkSbiFiles(
  files: readonly File[],
  columns?: SbiColumns,
): Promise<SbiCheck> {
  try {
    if (files.some((f) => /\.zip$/i.test(f.name))) return { issue: 'archive' };
    const tradeFile = files.find((f) => trades.test(f.name));
    const cashFile = files.find((f) => cash.test(f.name));
    if (files.length !== 2 || !tradeFile || !cashFile) return { issue: 'pair' };
    if (files.some((f) => !f.size || f.size > maxImportBytes)) return { issue: 'size' };
    const a = new Uint8Array(await tradeFile.arrayBuffer());
    const b = new Uint8Array(await cashFile.arrayBuffer());
    if (a.length === b.length && a.every((value, i) => value === b[i]))
      return { issue: 'duplicate' };
    const tradeShape = inspect(a, 'trades', columns?.trades);
    if ('issue' in tradeShape) return tradeShape;
    const cashShape = inspect(b, 'cash', columns?.cash);
    if ('issue' in cashShape) return cashShape;
    const result = {
      issue: null,
      trades: tradeShape.shape,
      cash: cashShape.shape,
      ...(tradeShape.importerId
        ? { execution: { index: files.indexOf(tradeFile), importerId: tradeShape.importerId } }
        : {}),
    };
    if (columns === undefined) return result;
    if (!tradeShape.index || !cashShape.index) return { issue: 'column' };
    return { ...result, overlap: compare(tradeShape.index, cashShape.index, columns) };
  } catch {
    return { issue: 'failed' };
  }
}
