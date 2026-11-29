import type { BrokerStatementLine } from '@svdt/domain';
import type { reconcileBrokerStatement } from '@svdt/tax-engine';

export interface StatementMeta {
  id: string;
  accountName: string;
  taxYear: number;
  sha256: string;
  lineCount: number;
  createdAt: string;
}
export type Statement = StatementMeta & { lines: BrokerStatementLine[] };
type EngineComparison = ReturnType<typeof reconcileBrokerStatement>;
export type Reconciliation = Omit<EngineComparison, 'form8949Worksheet'> & {
  statementId: string;
  form8949Worksheet?: EngineComparison['form8949Worksheet'];
};

export const sampleStatementId = '00000000-0000-4000-8000-000000000109';
export const statementAccount = /^[A-Za-z0-9._-]{1,64}$/;
export function validStatementYear(year: number) {
  return Number.isInteger(year) && year >= 2025 && year <= 9999;
}
