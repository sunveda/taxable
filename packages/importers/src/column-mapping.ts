import {
  canonicalTransactionTypes,
  csvDelimiters,
  csvDateOrders,
  type CsvDateOrder,
  csvDecimalMarks,
  type CsvDecimalMark,
  type CsvDelimiter,
  maxEncodedMappingLength,
  maxCsvHeaderRecord,
  isFixedUtcOffset,
  type FixedUtcOffset,
  type ColumnMapping,
  type TransactionLabel,
} from '@svdt/domain';
export type { ColumnMapping } from '@svdt/domain';
import { hashString } from './values';
import { normalizeHeader, type CsvTable, type RawRecord } from './csv';

export const mappedCsvId = 'svdt.mapped.v1';
export const canonicalColumns = [
  'timestamp',
  'type',
  'id',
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
] as const;
const allowed = new Set<string>(canonicalColumns);

export class ColumnMappingError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
// PostgreSQL JSONB stores Unicode scalar values and cannot represent NUL.
function isMappingText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes('\0') &&
    !/[\uD800-\uDFFF]/u.test(value)
  );
}
const types = new Set<string>(canonicalTransactionTypes);

function isMappingVersion(value: unknown): value is 2 | 3 | 4 | 5 | 6 {
  return value === 2 || value === 3 || value === 4 || value === 5 || value === 6;
}

function isVersionedMapping(
  mapping: ColumnMapping,
): mapping is Extract<ColumnMapping, { version: number }> {
  return isMappingVersion(mapping.version);
}

export function splitColumnMapping(mapping: ColumnMapping): {
  columns: Record<string, string>;
  transactionTypes: TransactionLabel[];
  defaultOffset: FixedUtcOffset;
  delimiter: CsvDelimiter;
  decimalMark?: CsvDecimalMark;
  headerRecord: number;
  dateOrder?: CsvDateOrder;
} {
  if (!isVersionedMapping(mapping))
    return {
      columns: mapping,
      transactionTypes: [],
      defaultOffset: 'Z',
      delimiter: ',',
      headerRecord: 1,
    };
  const dialect = 'delimiter' in mapping ? mapping : undefined;
  const delimiter = dialect?.delimiter ?? ',';
  // Version 4 always used strict, ungrouped numbers. Picking a later header on an
  // otherwise standard CSV must preserve legacy numbers such as "1,234".
  const decimalMark =
    dialect?.decimalMark ?? (mapping.version === 4 || delimiter !== ',' ? '.' : undefined);
  return {
    columns: mapping.columns,
    transactionTypes: mapping.transactionTypes,
    defaultOffset: mapping.version === 2 ? 'Z' : mapping.defaultOffset,
    delimiter,
    headerRecord: 'headerRecord' in mapping ? mapping.headerRecord : 1,
    ...(mapping.version === 6 ? { dateOrder: mapping.dateOrder } : {}),
    ...(decimalMark ? { decimalMark } : {}),
  };
}

export function validateColumnMapping(value: unknown): ColumnMapping {
  if (!isRecord(value)) throw new ColumnMappingError();
  if (encodeURIComponent(JSON.stringify(value)).length > maxEncodedMappingLength)
    throw new ColumnMappingError();
  const expanded = isMappingVersion(value.version);
  const rawColumns = expanded ? value.columns : value;
  if (!isRecord(rawColumns)) throw new ColumnMappingError();
  const columns: Record<string, string> = {};
  for (const [field, column] of Object.entries(rawColumns)) {
    if (!allowed.has(field) || !isMappingText(column) || column !== normalizeHeader(column))
      throw new ColumnMappingError();
    columns[field] = column;
  }
  if (!columns.timestamp || !columns.type) throw new ColumnMappingError();
  if (!expanded) return columns;
  if (!Array.isArray(value.transactionTypes)) throw new ColumnMappingError();
  const fieldCount = Object.keys(value).length;
  const seen = new Set<string>();
  const transactionTypes: TransactionLabel[] = [];
  for (const entry of value.transactionTypes) {
    if (
      !isRecord(entry) ||
      Object.keys(entry).length !== 2 ||
      !isMappingText(entry.source) ||
      entry.source !== entry.source.trim() ||
      seen.has(entry.source) ||
      types.has(entry.source.toLowerCase()) ||
      !canonicalTransactionTypes.some((type) => type === entry.type)
    )
      throw new ColumnMappingError();
    seen.add(entry.source);
    transactionTypes.push({ source: entry.source, type: entry.type as TransactionLabel['type'] });
  }
  if (value.version === 4 || value.version === 5 || value.version === 6) {
    const delimiter = csvDelimiters.find((item) => item === value.delimiter);
    const hasDecimalMark = 'decimalMark' in value;
    const decimalMark = csvDecimalMarks.find((item) => item === value.decimalMark);
    const extraFields = Number(value.version !== 4) + Number(value.version === 6); // headerRecord, then dateOrder
    if (
      fieldCount !== 5 + extraFields + Number(hasDecimalMark) ||
      !delimiter ||
      (hasDecimalMark && !decimalMark) ||
      !isFixedUtcOffset(value.defaultOffset)
    )
      throw new ColumnMappingError();
    const dialect = {
      columns,
      transactionTypes,
      defaultOffset: value.defaultOffset,
      delimiter,
      ...(decimalMark ? { decimalMark } : {}),
    };
    if (value.version === 4) return { version: 4, ...dialect };
    const record = value.headerRecord;
    if (
      typeof record !== 'number' ||
      !Number.isInteger(record) ||
      record < 1 ||
      record > maxCsvHeaderRecord
    )
      throw new ColumnMappingError();
    if (value.version === 6) {
      const dateOrder = csvDateOrders.find((order) => order === value.dateOrder);
      if (!dateOrder) throw new ColumnMappingError();
      return { version: 6, ...dialect, headerRecord: record, dateOrder };
    }
    return { version: 5, ...dialect, headerRecord: record };
  }
  if (value.version === 3) {
    if (fieldCount !== 4 || !isFixedUtcOffset(value.defaultOffset)) throw new ColumnMappingError();
    return { version: 3, columns, transactionTypes, defaultOffset: value.defaultOffset };
  }
  if (fieldCount !== 3) throw new ColumnMappingError();
  return { version: 2, columns, transactionTypes };
}

/** Skip preamble records while retaining physical source lines for warnings and evidence. */
export function mappedTable(
  records: RawRecord[],
  { columns, transactionTypes, headerRecord }: ReturnType<typeof splitColumnMapping>,
): CsvTable {
  const header = records[headerRecord - 1];
  if (!header) throw new ColumnMappingError();
  const source = header.fields.map(normalizeHeader);
  const aliases = new Map(transactionTypes.map(({ source, type }) => [source, type]));
  const fields = Object.entries(columns).map(([field, name]) => {
    const index = source.indexOf(name);
    if (index < 0 || index !== source.lastIndexOf(name)) throw new ColumnMappingError();
    return { field, index };
  });
  // Fingerprint original fields independently of the mapping and physical column order.
  // Number repeated header names so optional, unmapped duplicates still distinguish rows.
  const counts = new Map<string, number>();
  const sourceKeys = source.map((name) => {
    const ordinal = counts.get(name) ?? 0;
    counts.set(name, ordinal + 1);
    return hashString(name) + ':' + ordinal;
  });
  return {
    header: fields.map(({ field }) => field),
    headerLine: header.line,
    rows: records.slice(headerRecord).map(({ line, fields: values }) => {
      const cells = Object.fromEntries(
        fields.map(({ field, index }) => [field, (values[index] ?? '').trim()]),
      );
      if (cells.type) cells.type = aliases.get(cells.type) ?? cells.type;
      if (cells.id) return { line, cells };
      const identityCells: Record<string, string> = {};
      values.forEach((value, index) => {
        const trimmed = value.trim();
        if (trimmed) identityCells[sourceKeys[index] ?? 'extra:' + index] = trimmed;
      });
      return { line, cells, identityCells };
    }),
  };
}
