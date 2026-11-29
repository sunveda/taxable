/** Figures transcribed from a US broker statement. Each amount is in USD. */
export interface BrokerStatementLine {
  sourceLine: number;
  kind: 'sale' | 'aggregate';
  asset: string;
  quantity: string;
  dateAcquired: string | null;
  saleTransactionId?: string;
  basisReported: boolean | null;
  dateSold: string | null;
  proceeds: string;
  costBasis: string | null;
  coverage: 'covered' | 'noncovered' | 'unknown';
}
