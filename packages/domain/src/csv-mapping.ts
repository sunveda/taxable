export const maxEncodedMappingLength = 6000;
export const canonicalTransactionTypes = [
  'trade',
  'transfer',
  'income',
  'fee',
  'deposit',
  'withdrawal',
  'ignore',
] as const;
export type CanonicalTransactionType = (typeof canonicalTransactionTypes)[number];
export interface TransactionLabel {
  source: string;
  type: CanonicalTransactionType;
}
export type FixedUtcOffset = 'Z' | `${'+' | '-'}${string}`;

/** Civil offsets from UTC−14:00 to UTC+14:00. An unknown offset (-00:00) cannot anchor local time. */
export function isFixedUtcOffset(value: unknown): value is FixedUtcOffset {
  return (
    value === 'Z' ||
    (typeof value === 'string' &&
      value !== '-00:00' &&
      /^[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)$/.test(value) &&
      value.length === 6)
  );
}

export const maxCsvHeaderRecord = 15;
export const csvDelimiters = [',', ';', '\t'] as const;
export const csvDateOrders = ['dmy', 'mdy'] as const;
export type CsvDateOrder = (typeof csvDateOrders)[number];
export const csvDecimalMarks = ['.', ','] as const;
export type CsvDecimalMark = (typeof csvDecimalMarks)[number];
export type CsvDelimiter = (typeof csvDelimiters)[number];

interface MappedColumns {
  columns: Record<string, string>;
  transactionTypes: TransactionLabel[];
}

export type ColumnMapping =
  | Record<string, string>
  | (MappedColumns & { version: 2 })
  | (MappedColumns & { version: 3; defaultOffset: FixedUtcOffset })
  | (MappedDialect & { version: 4 })
  | (MappedDialect & { version: 5; headerRecord: number })
  | (MappedDialect & { version: 6; headerRecord: number; dateOrder: CsvDateOrder });

interface MappedDialect extends MappedColumns {
  defaultOffset: FixedUtcOffset;
  delimiter: CsvDelimiter;
  decimalMark?: CsvDecimalMark;
}
