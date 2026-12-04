import { snapshotIdPattern } from './api-types';
import type { BrokerStatementLine, selectedBrokerSources } from '@svdt/domain';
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
  statementSha256?: string;
  form8949Worksheet?: EngineComparison['form8949Worksheet'];
};

export const statementIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Only a complete, checksum-pinned selection can be offered as an originals bundle. */
export function canBundleOriginals(sources: ReturnType<typeof selectedBrokerSources>) {
  return (
    sources !== null &&
    sources.size > 0 &&
    Array.from(sources).every(
      ([id, source]) =>
        statementIdPattern.test(id) &&
        !source.conflict &&
        typeof source.sha256 === 'string' &&
        snapshotIdPattern.test(source.sha256),
    )
  );
}

export function matchesStatementId(statement: Statement, id: string) {
  return (
    typeof statement?.id === 'string' &&
    statementIdPattern.test(statement.id) &&
    statement.id.toLowerCase() === id.toLowerCase()
  );
}

export function statementFileStem(id: string, demo: boolean) {
  return `${demo ? 'demo-' : ''}broker-statement-${id}`;
}

export const sampleStatementId = '00000000-0000-4000-8000-000000000109';
export const statementAccount = /^[A-Za-z0-9._-]{1,64}$/;
export function validStatementYear(year: number) {
  return Number.isInteger(year) && year >= 2025 && year <= 9999;
}

export interface UnreportedRequest {
  accountName: string;
  replacements?: { previousId: string; currentId: string }[];
  confirmed?: { reviewKey: string; saleTransactionId?: string }[];
}

export interface UnreportedWorksheet {
  accountName: string;
  statementIds: string[];
  /** Older API responses and saved reports contain only current statement IDs. */
  statementEvidence?: { id: string; sha256: string; replacedBy: string | null }[];
  entries: ({
    disposalId: string;
  } & (
    | { status: 'reported' }
    | { status: 'needs_review'; reason: 'statement_match' | 'engine_issue' | 'holding_period' }
    | { status: 'awaiting_confirmation'; reviewKey: string }
    | {
        status: 'draft';
        columns: {
          box: 'I' | 'L';
          description: string;
          dateAcquired: string;
          dateSold: string;
          proceeds: string;
          costBasis: string;
          gain: string;
          adjustmentCode: null;
          adjustment: null;
        };
      }
  ))[];
}
