import type { Reconciliation, UnreportedRequest, UnreportedWorksheet } from './broker-statements';
import type {
  AverageBasis,
  LotReduction,
  Override,
  OverrideOutcome,
  SpecificIdentification,
  ValuationSource,
} from '@svdt/tax-engine';
import type { LedgerEvent, PriceQuote } from '@svdt/domain';
import type { TransferMatch } from '@svdt/importers';
import type { CalculationProvenance } from '@svdt/tax-engine/report-provenance';

/**
 * JSON shapes of the svdt API (`apps/api`, OpenAPI at /v1/openapi.json). Decimals are exact
 * strings. Hand-written until `packages/api-client` is generated from the OpenAPI document.
 */

export const snapshotIdPattern = /^[0-9a-f]{64}$/;

export type Jurisdiction = 'us' | 'jp';
export type Method = 'FIFO' | 'LIFO' | 'HIFO' | 'MOVING_AVERAGE' | 'TOTAL_AVERAGE';

export type OverrideAction = Override['action'];

export type { AssetAmount, LedgerEvent } from '@svdt/domain';

export interface EventRow {
  importId: string;
  sourceRows?: { header: string[]; rows: { line: number; fields: string[] }[] } | null;
  id: string;
  accountName: string;
  occurredAt: string;
  importerId: string;
  filename?: string | null;
  event: LedgerEvent;
}

export interface EventPage {
  total?: number;
  data: EventRow[];
  nextCursor: string | null;
}

export interface ImportWarning {
  previousEventIds?: string[];
  line: number | null;
  code: string;
  message: string;
  messageJa?: string;
}

export interface ImportWarningPage {
  line?: number;
  countsByCode?: Record<string, number>;
  code?: string;
  accountName: string;
  filename: string | null;
  total: number;
  data: ImportWarning[];
}

export interface ImportResult {
  importId: string;
  importer: { id: string; name: string; status: 'verified' | 'unverified' };
  encoding: string;
  stats: { rows: number; imported: number; skipped: number };
  warnings: ImportWarning[];
  upserted: number;
  skippedWithdrawalPairs: number;
  supersededWithdrawalFees: number;
  conflicts: string[];
  hasConflictReport?: true;
}

export interface ImportSummary {
  sha256?: string;
  id: string;
  accountName: string;
  filename: string | null;
  importerId: string;
  stats: { rows: number; imported: number; skipped: number };
  upserted?: number;
  hasConflictReport?: true;
  writeDetails?: {
    conflictCount: number;
    skippedWithdrawalPairs: number;
    supersededWithdrawalFees: number;
  };
  warningCount: number;
  createdAt: string;
}

export interface OverrideRow {
  id: string;
  eventId: string;
  author: string;
  note: string | null;
  action: OverrideAction;
  createdAt: string;
}

export interface SuggestedResolution {
  referenceQuote?: PriceQuote;
  override: { eventId: string; action: OverrideAction };
  confidence: number;
  message: string;
  params: Record<string, string>;
}

export interface Issue {
  id: string;
  kind: string;
  eventIds: string[];
  asset: string | null;
  taxYear: number;
  impact: { min: string; max: string };
  impactKnown: boolean;
  message: string;
  params: Record<string, string>;
  suggestedResolution?: SuggestedResolution;
}

export interface Disposal {
  id: string;
  eventId: string;
  kind: string;
  accountId: string;
  asset: string;
  quantity: string;
  disposedAt: string;
  acquiredAt: string | null;
  proceeds: string;
  proceedsSource?: ValuationSource;
  sellingCostsSource?: ValuationSource;
  sellingCosts: string;
  costBasis: string;
  gain: string;
  term: 'short' | 'long' | null;
  lotId: string | null;
  basisShortfall: boolean;
  averageBasis?: AverageBasis<string>;
  ruleRefs: string[];
}

export interface IncomeRecord {
  id: string;
  eventId: string;
  accountId: string;
  asset: string;
  incomeType: string;
  quantity: string;
  receivedAt: string;
  value: string;
  taxable: boolean;
  valueSource?: ValuationSource;
  ruleRefs: string[];
}

export interface Lot {
  id: string;
  accountId: string;
  asset: string;
  quantity: string;
  costBasis: string;
  acquiredAt: string;
  origin: string;
  eventId: string | null;
  parentLotId: string | null;
  /** Only open individual lots have a year-end balance. Acquisition amounts stay intact. */
  yearEnd?: {
    quantity: string;
    costBasis: string;
    reductions?: LotReduction<string>[];
  };
  ruleRefs: string[];
}

export interface Holding {
  accountId: string | null;
  asset: string;
  method: Method;
  quantity: string;
  costBasis: string;
}

interface Bucket {
  proceeds: string;
  sellingCosts: string;
  costBasis: string;
  gain: string;
}

export type Summary =
  | {
      model: 'us_capital_gains';
      shortTerm: Bucket;
      longTerm: Bucket;
      ordinaryIncome: string;
      reportedOrdinaryIncome: string;
      form8949?: {
        disposalId: string;
        part: 'I' | 'II';
        description: string;
        dateAcquired: string;
        dateSold: string;
        proceeds: string;
        costBasis: string;
        gain: string;
      }[];
      form8949Totals: {
        partI: { proceeds: string; costBasis: string; gain: string };
        partII: { proceeds: string; costBasis: string; gain: string };
      };
    }
  | {
      model: 'jp_miscellaneous_income';
      disposals: Bucket;
      income: Record<string, string>;
      incomeTotal: string;
      expenses: string;
      miscellaneousIncome: string;
      taxableMiscellaneousIncome: string;
      reported: {
        revenue: string;
        necessaryExpenses: string;
        miscellaneousIncome: string;
        taxableMiscellaneousIncome: string;
      };
    };

export interface Calculation {
  specificIdentifications?: readonly SpecificIdentification[];
  /** Older API responses predate the v1 manifest. Preserve their original payload on download. */
  provenance?: CalculationProvenance;
  reconciliation?: Reconciliation;
  unreportedSalesWorksheet?: UnreportedWorksheet;
  engineVersion: string;
  rulePack: { id: Jurisdiction; version: string; status: string };
  taxYear: number;
  reportingCurrency: string;
  timeZone: string;
  methods: Record<string, Method>;
  disposals: Disposal[];
  income: IncomeRecord[];
  expenses: {
    id: string;
    eventId: string;
    accountId: string;
    asset: string;
    quantity: string;
    paidAt: string;
    value: string;
    valueSource?: ValuationSource;
    ruleRefs: string[];
  }[];
  lots: Lot[];
  holdings: Holding[];
  issues: Issue[];
  correctionHistory?: Override[];
  correctionSourceEventIds?: string[];
  overrides: { overrideId: string; eventId: string; status: string; reason?: string }[];
  // Archived reports created before match evidence contain only the three IDs.
  transferMatches: (Omit<TransferMatch, 'evidence'> & {
    evidence?: TransferMatch['evidence'] | null;
  })[];
  summary: Summary;
}

export interface SavedFigure {
  reportId: string;
  path: string;
  value: string;
  unit: string;
  reportingCurrency: string;
  row: Record<string, unknown>;
  taxYear?: number;
  timeZone?: string;
  valuationInputs?: {
    field: 'proceeds' | 'sellingCosts' | 'value';
    amount: string;
    source: ValuationSource | null;
  }[];
  disposal: Disposal | null;
  transferMatches?: Calculation['transferMatches'];
  lotHistory: { status: 'recorded' | 'incomplete' | 'not_applicable'; lots: Lot[] };
  sourceTransactions: {
    eventId: string;
    archivedSourceHref: string | null;
    correctionCount?: number;
  }[];
  rulePack: Calculation['rulePack'];
  rules: {
    id: string;
    citation: {
      summary: string;
      source: string;
      url?: string;
      reviewStatus: 'draft' | 'reviewed';
    } | null;
  }[];
}
export interface SavedFormTotal {
  kind: 'form8949_total';
  taxYear?: number;
  jurisdiction?: Jurisdiction;
  timeZone?: string;
  reportId: string;
  path: string;
  part: 'I' | 'II';
  value: string;
  unit: string;
  lineSum: string;
  matchesRecordedLines: boolean;
  offset: number;
  totalLines: number;
  nextOffset: number | null;
  lines: { path: string; date?: string; disposalId: string; description: string; value: string }[];
}

export type SavedJapaneseTotal = Omit<SavedFormTotal, 'kind' | 'part' | 'lines'> & {
  kind: 'jp_record_total';
  collection: 'income' | 'expenses' | 'disposals';
  lines: { path: string; date?: string; recordId: string; description: string; value: string }[];
};
export type SavedUsOrdinaryIncome = Omit<SavedJapaneseTotal, 'kind' | 'collection'> & {
  kind: 'us_ordinary_income';
  collection: 'income';
  reportedOrdinaryIncome: string | null;
};
export type SavedUsTermTotal = Omit<SavedJapaneseTotal, 'kind' | 'collection'> & {
  kind: 'us_term_total';
  collection: 'disposals';
  bucket: 'shortTerm' | 'longTerm';
};
export type SavedTotal =
  SavedFormTotal | SavedJapaneseTotal | SavedUsOrdinaryIncome | SavedUsTermTotal;

export interface ArchivedSourceRows {
  importerId?: string;
  eventId: string;
  importId: string;
  filename: string | null;
  sha256: string;
  sourceRows: NonNullable<EventRow['sourceRows']>;
}

type ComparedOutcome = Pick<OverrideOutcome, 'status' | 'reason'> & { details: boolean };

export interface ComparedPeriod {
  jurisdiction: Jurisdiction;
  taxYear: number;
  timeZone?: string;
  reportingCurrency?: string;
}
export interface SavedReportComparison {
  periods?: { before: ComparedPeriod | null; after: ComparedPeriod | null };
  before: string;
  after: string;
  lotSelections?: { before: number; after: number; unchanged: boolean };
  issueChanges?: {
    kind: string;
    asset: string | null;
    eventIds: string[];
    before: { rank: number; impactKnown: boolean } | null;
    after: { rank: number; impactKnown: boolean } | null;
  }[];
  issueCounts?: {
    beforeOnly: number;
    both: number;
    afterOnly: number;
    unknownBefore: number;
    unknownAfter: number;
    becameKnown: number;
    becameUnknown: number;
  };
  correctionOutcomes?: {
    added: number;
    removed: number;
    changed: number;
    rows: {
      overrideId: string;
      eventId: string;
      before: ComparedOutcome | null;
      after: ComparedOutcome | null;
    }[];
  };
  changedInputs: (
    'ledger' | 'overrides' | 'prices' | 'openingPositions' | 'settings' | 'brokerEvidence'
  )[];
  changes: (
    | { path: string; change: 'added'; after: unknown }
    | { path: string; change: 'removed'; before: unknown }
    | { path: string; change: 'modified'; before: unknown; after: unknown }
  )[];
  totalChanges: number;
  nextOffset: number | null;
}

export type SavedReportFilters = Partial<Pick<SavedCalculation, 'jurisdiction' | 'taxYear'>> & {
  order?: 'newest' | 'oldest';
};

export interface SavedCalculation {
  id: string;
  jurisdiction: Jurisdiction;
  taxYear: number;
  timeZone?: string;
  savedAt: string;
}

export interface CalculateRequest {
  specificIdentifications?: Calculation['specificIdentifications'];
  archiveReportId?: string;
  brokerStatementId?: string;
  openingBalanceId?: string;
  priceSnapshotId?: string;
  unreportedSales?: UnreportedRequest;
  jurisdiction: Jurisdiction;
  taxYear: number;
  methods?: { default?: Method };
  /** IANA time zone; used by rule packs that date events in the user's zone (US). */
  timeZone?: string;
}

/** An error the API reported, with its machine-readable code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly line?: number,
    readonly column?: string,
    readonly matchingImporterIds?: string[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
