import type { AccountId, LedgerEvent } from '@svdt/domain';
import type { CsvTable } from './csv';

export const warningCodes = [
  'unknown_type',
  'unsupported_type',
  'invalid_number',
  'invalid_timestamp',
  'unrecognized_row',
  'assumption',
] as const;
export type WarningCode = (typeof warningCodes)[number];

/** A row we couldn't import as-is. Rows are never dropped silently. */
export interface ImportWarning {
  /** Receipt links to existing ledger entries from the same account and matching source row or execution. */
  previousEventIds?: string[];
  /** 1-based line number in the source file; `null` for file-level warnings. */
  line: number | null;
  code: WarningCode;
  message: string;
  /** Japanese explanation when supplied by the importer. */
  messageJa?: string;
}

export const amountUnits = [
  ['sent_quantity', 'sent_asset'],
  ['received_quantity', 'received_asset'],
  ['fee_quantity', 'fee_asset'],
  ['value', 'value_currency'],
  ['cost_basis', 'cost_basis_currency'],
  ['sent_value', 'sent_value_currency'],
  ['fee_value', 'fee_value_currency'],
] as const;

export interface ImportContext {
  /** The user's name for this account, e.g. `coinbase` or `bitflyer-main`. */
  accountId: AccountId;
  /** Opt in to canonical source line diagnostics for local previews only. */
  trackGeneratedIds?: boolean;
  /** Collect conflicting canonical column pairs for on-device checks. */
  trackUnitConflicts?: boolean;
  /** Include paired and unmatched Kraken staking rows in local previews. */
  trackStakingPairs?: boolean;
}

export interface ImportResult {
  /** Zero-based event offsets where a single withdrawal row emits the next fee as well. */
  pairedWithdrawals?: ReadonlySet<number>;
  unitConflicts?: { line: number; pairs: (typeof amountUnits)[number][] }[];
  unmatchedStaking?: {
    direction: 'stake' | 'unstake';
    stakingLine: number;
    reason: 'no_spot' | 'time' | 'quantity' | 'already_paired';
  }[];
  stakingPairs?: { direction: 'stake' | 'unstake'; spotLine: number; stakingLine: number }[];
  /** Accepted canonical rows without an ID, once per source row even for withdrawal fees. */
  generatedIdRows?: { line: number; firstLine?: number }[];
  /** Accepted canonical source rows with explicit IDs. Ledger exports represent individual events. */
  canonicalSourceRows?: { id: string; line: number; generatesFeeEvent: boolean }[];
  events: LedgerEvent[];
  warnings: ImportWarning[];
  /** Data rows read, rows turned into events, and rows intentionally skipped (e.g. fiat deposits). */
  stats: { rows: number; imported: number; skipped: number };
  /** Candidate IDs for excluded rows. An empty map records that the importer checked every row. */
  priorEventIdsByLine?: ReadonlyMap<number, readonly string[]>;
}

/**
 * How much we trust our knowledge of a file format.
 * `unverified`: built from public descriptions and synthetic fixtures; must be checked
 * against real (anonymized) exports before it is enabled for users.
 */
export interface FormatProvenance {
  status: 'verified' | 'unverified';
  sources: string[];
  notes?: string;
}

export interface CsvImporter {
  id: string;
  name: string;
  /** Markets whose users this importer serves first. */
  markets: readonly ('us' | 'jp')[];
  format: FormatProvenance;
  /** All of these must appear in the header row for the importer to claim a file. */
  requiredColumns: readonly string[];
  /** Require exactly the listed headings to avoid ignoring fees or other settlement fields. */
  exactColumns?: boolean;
  /** An equivalent layout of the same report with renamed headings. */
  alternateColumns?: readonly string[];
  parse(table: CsvTable, ctx: ImportContext): ImportResult;
}
