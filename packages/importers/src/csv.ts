/** RFC 4180 CSV parsing, plus header-row discovery for files with preamble lines. */

import type { CsvDelimiter } from '@svdt/domain';

export interface CsvRow {
  /** 1-based line number where the record starts. */
  line: number;
  cells: Record<string, string>;
  /** Original source fields when column mapping projects only part of the row. */
  identityCells?: Record<string, string>;
}

export interface CsvTable {
  header: string[];
  /** 1-based line number of the header row. */
  headerLine: number;
  rows: CsvRow[];
}

export interface RawRecord {
  line: number;
  fields: string[];
}

export class UnclosedCsvQuoteError extends Error {
  constructor(readonly line: number) {
    super(`Unclosed quoted field in the CSV record starting on line ${line}.`);
    this.name = 'UnclosedCsvQuoteError';
  }
}

export function parseCsvRecords(
  text: string,
  limit = Infinity,
  delimiter: CsvDelimiter = ',',
): RawRecord[] {
  return readRecords(text, limit, delimiter, true);
}

/** Completed records for column selection. The full import still reports malformed source rows. */
export function sampleCsvRecords(
  text: string,
  limit: number,
  delimiter: CsvDelimiter,
): RawRecord[] {
  return readRecords(text, limit, delimiter, false);
}

function readRecords(
  text: string,
  limit: number,
  delimiter: CsvDelimiter,
  strict: boolean,
): RawRecord[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: RawRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endField = (): void => {
    fields.push(field);
    field = '';
  };
  const endRecord = (): void => {
    endField();
    if (!(fields.length === 1 && fields[0] === '')) records.push({ line: recordLine, fields });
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
        }
      } else {
        if (ch === '\n' || (ch === '\r' && src[i + 1] !== '\n')) line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      if (records.length >= limit) return records;
      line++;
      recordLine = line;
    } else {
      field += ch;
    }
  }
  if (inQuotes) {
    if (strict) throw new UnclosedCsvQuoteError(recordLine);
    return records;
  }
  if (field !== '' || fields.length > 0) endRecord();
  return records;
}

/** Header cells are compared after trimming and collapsing whitespace. */
export function normalizeHeader(cell: string): string {
  return cell.trim().replace(/\s+/g, ' ');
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
  for (let r = 0; r < Math.min(scanRows, records.length); r++) {
    const rec = records[r]!;
    const header = rec.fields.map(normalizeHeader);
    if (!requiredColumns.every((c) => header.includes(c))) continue;
    const rows = records.slice(r + 1).map((rr) => {
      const cells: Record<string, string> = {};
      header.forEach((h, i) => {
        if (h !== '' && !(h in cells)) cells[h] = (rr.fields[i] ?? '').trim();
      });
      return { line: rr.line, cells };
    });
    return { header, headerLine: rec.line, rows };
  }
  return null;
}
