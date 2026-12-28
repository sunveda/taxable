/** RFC 4180 CSV parsing, plus header-row discovery for files with preamble lines. */

import type { ImportWarning } from './types';

export function extraValuesWarning(line: number, lang: 'en' | 'ja' = 'en'): ImportWarning {
  return {
    line,
    code: 'unrecognized_row',
    message:
      lang === 'ja'
        ? 'ヘッダーの列数を超える値があります。カンマを含む値は二重引用符で囲むか、不足している列名を追加してください。'
        : 'Values extend beyond the CSV header. Quote fields containing commas or add the missing column heading.',
  };
}

/** One-based position of the first populated field beyond the header, if any. */
export function firstExtraColumn(
  fields: readonly string[],
  headerWidth: number,
): number | undefined {
  for (let i = headerWidth; i < fields.length; i++) {
    if (fields[i]!.trim()) return i + 1;
  }
  return undefined;
}

interface RecordPosition {
  /** 1-based line number where the record starts. */
  line: number;
  /** Older imports ignored standalone CRs inside quoted fields when generating IDs. */
  legacyIdLine?: number;
}

export interface CsvRow extends RecordPosition {
  /** The record contains a nonblank value beyond the final header column. */
  hasExtraValues?: boolean;
  cells: Record<string, string>;
}

export interface CsvTable {
  header: string[];
  /** 1-based line number of the header row. */
  headerLine: number;
  rows: CsvRow[];
}

interface RawRecord extends RecordPosition {
  fields: string[];
}

export class CsvInputError extends Error {
  constructor(
    readonly code: 'unclosed_csv_quote' | 'invalid_csv_quote' | 'duplicate_csv_column',
    message: string,
    readonly line: number,
    readonly column?: string,
  ) {
    super(message);
    this.name = 'CsvInputError';
  }
}

export class UnclosedCsvQuoteError extends CsvInputError {
  constructor(line: number) {
    super(
      'unclosed_csv_quote',
      `Unclosed quoted field in the CSV record starting on line ${line}.`,
      line,
    );
    this.name = 'UnclosedCsvQuoteError';
  }
}

export class InvalidCsvQuoteError extends CsvInputError {
  constructor(line: number) {
    super(
      'invalid_csv_quote',
      `Unexpected character next to a quote in the CSV record starting on line ${line}.`,
      line,
    );
    this.name = 'InvalidCsvQuoteError';
  }
}

export function parseCsvRecords(
  text: string,
  options: { strictQuotes?: boolean; legacyIdLines?: boolean } = {},
): RawRecord[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: RawRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let closedQuote = false;
  let line = 1;
  let recordLine = 1;
  let quotedCarriageReturns = 0;
  let recordIdLine = 1;

  const endField = (): void => {
    closedQuote = false;
    fields.push(field);
    field = '';
  };
  const endRecord = (): void => {
    const quoted = options.strictQuotes && closedQuote;
    endField();
    if (quoted || !(fields.length === 1 && fields[0] === '')) {
      const record: RawRecord = { line: recordLine, fields };
      if (options.legacyIdLines && recordIdLine !== recordLine) record.legacyIdLine = recordIdLine;
      records.push(record);
    }
    fields = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          closedQuote = true;
        }
      } else {
        if (ch === '\n') line++;
        else if (ch === '\r' && src[i + 1] !== '\n') {
          line++;
          quotedCarriageReturns++;
        }
        field += ch;
      }
      continue;
    }
    if (
      options.strictQuotes &&
      ((closedQuote && ch !== ',' && ch !== '\r' && ch !== '\n') || (ch === '"' && field !== ''))
    ) {
      throw new InvalidCsvQuoteError(recordLine);
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
      recordIdLine = line - quotedCarriageReturns;
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new UnclosedCsvQuoteError(recordLine);
  if (field !== '' || fields.length > 0 || (options.strictQuotes && closedQuote)) endRecord();
  return records;
}

/** Only headings interpreted by this importer must be unambiguous. */
export function assertUniqueColumns(
  table: CsvTable,
  recognized: ReadonlySet<string>,
  format: string,
): void {
  const seen = new Set<string>();
  for (const column of table.header) {
    if (!recognized.has(column)) continue;
    if (seen.has(column)) {
      throw new CsvInputError(
        'duplicate_csv_column',
        `Duplicate ${format} CSV column "${column}" on line ${table.headerLine}.`,
        table.headerLine,
        column,
      );
    }
    seen.add(column);
  }
}

/** Header cells are compared after trimming and collapsing whitespace. */
export function normalizeHeader(cell: string): string {
  return cell.trim().replace(/\s+/g, ' ');
}

/** The first header matching this import format, after any export preamble. */
export function findHeaderIndex(
  records: RawRecord[],
  requiredColumns: readonly string[],
  scanRows = 15,
): number {
  for (let i = 0; i < Math.min(records.length, scanRows); i++) {
    const header = records[i]!.fields.map(normalizeHeader);
    if (requiredColumns.every((column) => header.includes(column))) return i;
  }
  return -1;
}

/**
 * Finds the first row (within the first `scanRows`) containing every required column and
 * uses it as the header. Rows before it (e.g. Coinbase's account preamble) are ignored.
 */
export function toTable(
  records: RawRecord[],
  requiredColumns: readonly string[],
  scanRows = 15,
): CsvTable | null {
  const r = findHeaderIndex(records, requiredColumns, scanRows);
  return r < 0 ? null : tableFromHeader(records, r);
}

/** Materialize only the chosen format once detection has located its header. */
export function tableFromHeader(records: RawRecord[], headerIndex: number): CsvTable {
  const rec = records[headerIndex]!;
  const header = rec.fields.map(normalizeHeader);
  const rows = records.slice(headerIndex + 1).map(({ fields, ...position }) => {
    const cells: Record<string, string> = {};
    header.forEach((h, i) => {
      if (h !== '' && !(h in cells)) cells[h] = (fields[i] ?? '').trim();
    });
    if (firstExtraColumn(fields, header.length) !== undefined) {
      return { ...position, cells, hasExtraValues: true };
    }
    return { ...position, cells };
  });
  return { header, headerLine: rec.line, rows };
}
