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
export type ColumnMapping =
  | Record<string, string>
  | { version: 2; columns: Record<string, string>; transactionTypes: TransactionLabel[] };
