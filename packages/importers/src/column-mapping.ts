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

export type ColumnMapping = Record<string, string>;
export class ColumnMappingError extends Error {}

export function validateColumnMapping(value: unknown): ColumnMapping {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ColumnMappingError();
  const entries = Object.entries(value);
  for (const [field, column] of entries) {
    if (
      !allowed.has(field) ||
      typeof column !== 'string' ||
      !column ||
      column.length > 128 ||
      column !== normalizeHeader(column)
    )
      throw new ColumnMappingError();
  }
  const mapping = Object.fromEntries(entries) as ColumnMapping;
  if (
    !mapping.timestamp ||
    !mapping.type ||
    encodeURIComponent(JSON.stringify(mapping)).length > 6000
  )
    throw new ColumnMappingError();
  return mapping;
}

/** A mapped export starts with its header. Keep physical source line numbers for warnings and evidence. */
export function mappedTable(records: RawRecord[], mapping: ColumnMapping): CsvTable {
  const header = records[0];
  if (!header) throw new ColumnMappingError();
  const source = header.fields.map(normalizeHeader);
  const fields = Object.entries(mapping).map(([field, name]) => {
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
    rows: records.slice(1).map(({ line, fields: values }) => {
      const cells = Object.fromEntries(
        fields.map(({ field, index }) => [field, (values[index] ?? '').trim()]),
      );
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
