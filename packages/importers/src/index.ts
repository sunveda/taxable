import { decodeText } from './text';
export { isFiatTicker } from './assets';
import { CsvInputError, findHeaderIndex, parseCsvRecords, tableFromHeader, toTable } from './csv';
import { binanceUsCsv } from './formats/binance-us';
import { bitbankBrokerageCsv, bitbankExecutionCsv } from './formats/bitbank';
import { bitTradeBrokerageCsv, bitTradeExchangeCsv } from './formats/bittrade';
import { canonicalCsv } from './formats/canonical';
import { coinbaseCsv } from './formats/coinbase';
import { cryptoComCsv } from './formats/cryptocom';
import { geminiCsv } from './formats/gemini';
import { gmoCoinCsv } from './formats/gmo-coin';
import { bitflyerCsv, jpIndustryStandardCsv } from './formats/japan';
import { krakenLedgersCsv } from './formats/kraken';
import { sbiTradeReport } from './formats/sbi';
export { sbiTradeReport };
import { warningCodes, type WarningCode } from './types';
import type { CsvImporter, ImportContext, ImportResult, ImportWarning } from './types';

export * from './types';
export {
  coinbaseConversionReviewLines,
  coinbaseDuplicateColumns,
  coinbaseMissingValuationCurrencyLines,
  coinbaseUnitConflictReviews,
} from './formats/coinbase';
export {
  bitflyerAssetLockLines,
  bitflyerAssetLockReviews,
  jpIncreaseReviews,
} from './formats/japan';
export { krakenLedgerReference } from './formats/kraken';
export { geminiWorkbookFields } from './formats/gemini';
export { decodeText };
export {
  matchTransfers,
  explainTransferMatches,
  type UnmatchedReason,
  isCurrentTransfer,
  reportTransferMatches,
  type MatchOptions,
  type TransferMatch,
} from '@svdt/domain';
export {
  CsvInputError,
  findHeaderIndex,
  firstExtraColumn,
  parseCsvRecords,
  toTable,
  InvalidCsvQuoteError,
  UnclosedCsvQuoteError,
  type CsvTable,
} from './csv';

/** Registered importers. Detection prefers the importer whose required columns match most. */
export const csvImporters: readonly CsvImporter[] = [
  canonicalCsv,
  coinbaseCsv,
  binanceUsCsv,
  geminiCsv,
  cryptoComCsv,
  krakenLedgersCsv,
  jpIndustryStandardCsv,
  bitflyerCsv,
  gmoCoinCsv,
  bitbankBrokerageCsv,
  bitbankExecutionCsv,
  bitTradeBrokerageCsv,
  bitTradeExchangeCsv,
  sbiTradeReport,
];

export class UnknownFormatError extends Error {
  constructor(selected?: CsvImporter) {
    super(
      selected
        ? `${selected.name} requires a header row containing ${selected.exactColumns ? 'exactly' : 'all of'} these columns: ${selected.requiredColumns.join(', ')}.`
        : 'Unrecognized CSV format. Convert it to the svdt canonical CSV (docs/spec/canonical-csv.md).',
    );
    this.name = 'UnknownFormatError';
  }
}

export class AmbiguousFormatError extends Error {
  readonly matchingImporterIds: string[];

  constructor(matches: CsvImporter[]) {
    super(
      `Choose the CSV format to import. Matching formats: ${matches.map((format) => format.name).join(', ')}.`,
    );
    this.name = 'AmbiguousFormatError';
    this.matchingImporterIds = matches.map((format) => format.id);
  }
}

export interface DetectedImport extends ImportResult {
  importer: Pick<CsvImporter, 'id' | 'name' | 'format'>;
}

/** Keep import detection, receipt evidence and the pair checker on the same header. */
export function findImporterHeaderIndex(
  records: ReturnType<typeof parseCsvRecords>,
  importer: CsvImporter,
): number {
  const standard = findHeaderIndex(records, importer.requiredColumns);
  const alternate = importer.alternateColumns
    ? findHeaderIndex(records, importer.alternateColumns)
    : -1;
  const first = standard < 0 ? alternate : alternate < 0 ? standard : Math.min(standard, alternate);
  if (first < 0) return -1;
  return !importer.exactColumns || records[first]!.fields.length === importer.requiredColumns.length
    ? first
    : -1;
}

/** File-level warnings follow numbered rows. Equal lines retain the parser's emission order. */
export function compareWarningLines(
  a: Pick<ImportWarning, 'line'>,
  b: Pick<ImportWarning, 'line'>,
): number {
  return (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER);
}

// A filter names a positive physical record start, never an offset into the warning list.
export const warningLinePattern = /^[1-9][0-9]{0,8}$/;

// Saved receipts can include private messages and ledger IDs. Only emit known
// codes and source positions, including for receipts created by older parsers.
export function savedWarningCsv(
  warnings: readonly { code: string; line: number | null }[],
  code?: WarningCode,
  sourceLine?: number,
): string {
  const allowed: ReadonlySet<string> = new Set(warningCodes);
  const rows = ['issue,source_line'];
  for (const warning of [...warnings].sort(compareWarningLines)) {
    const { line } = warning;
    if (!allowed.has(warning.code) || (line !== null && (!Number.isSafeInteger(line) || line < 1)))
      throw new Error('Invalid saved warning');
    if (sourceLine !== undefined && line !== sourceLine) continue;
    if (!code || warning.code === code) rows.push(`${warning.code},${line ?? ''}`);
  }
  return rows.join('\r\n') + '\r\n';
}

/**
 * Detects the format of a CSV export and imports it.
 * Pass `importerId` to skip detection.
 */
export function importCsv(
  text: string,
  ctx: ImportContext & { importerId?: string },
): DetectedImport {
  // Fallback Kraken event IDs use the historical counter. Exported evidence uses physical lines.
  const records = parseCsvRecords(text, { legacyIdLines: true, strictQuotes: true });
  const candidates = ctx.importerId
    ? csvImporters.filter((i) => i.id === ctx.importerId)
    : csvImporters;
  const matches = candidates
    .map((importer) => ({
      importer,
      headerIndex: findImporterHeaderIndex(records, importer),
    }))
    .filter(({ headerIndex }) => headerIndex >= 0)
    .sort((a, b) => b.importer.requiredColumns.length - a.importer.requiredColumns.length);
  const best = matches[0];
  if (!best) throw new UnknownFormatError(ctx.importerId ? candidates[0] : undefined);
  const { importer, headerIndex } = best;
  const topMatches = matches.filter(
    (match) => match.importer.requiredColumns.length === importer.requiredColumns.length,
  );
  if (topMatches.length > 1)
    throw new AmbiguousFormatError(topMatches.map((match) => match.importer));
  const result = importer.parse(tableFromHeader(records, headerIndex), ctx);
  result.warnings.sort(compareWarningLines);
  return {
    importer: { id: importer.id, name: importer.name, format: importer.format },
    ...result,
  };
}
export {
  checkBrokerStatementRows,
  inspectBrokerStatement,
  type StatementIssueCode,
  parseBrokerStatement,
  BrokerStatementError,
} from './broker-statement';

export {
  ledgerExportEvents,
  ledgerExportFormat,
  ledgerTextEncoding,
  ledgerSelectionFormat,
  writeLedgerSelection,
  writeLedgerCsv,
  type LedgerExportRow,
} from './ledger-export';

/** Confirm which fee IDs were generated by a withdrawal on each physical source line.
 * An older file that cannot be read by the current importer cannot establish ownership. */
export function generatedWithdrawalFees(
  content: Uint8Array,
  accountId: string,
): Map<string, string> {
  try {
    const records = parseCsvRecords(decodeText(content).text);
    const table = toTable(records, canonicalCsv.requiredColumns);
    if (!table) return new Map();
    const previous = canonicalCsv.parse(table, { accountId }, 'identify_archived_fees');
    return new Map(
      (previous.canonicalSourceRows ?? [])
        .filter((row) => row.generatesFeeEvent)
        .map((row) => [`line ${row.line}`, row.id + ':fee']),
    );
  } catch (error) {
    if (error instanceof CsvInputError) return new Map();
    throw error;
  }
}

/** Original decoded CSV fields at the physical record starts named by this ledger event. */
export function readSourceRows(
  content: Uint8Array,
  importerId: string,
  sourceRef?: string,
): { header: string[]; rows: { line: number; fields: string[] }[] } | null {
  const match = /^lines? (\d+(?:,\s*\d+)*)$/.exec(sourceRef ?? '');
  const importer = csvImporters.find((candidate) => candidate.id === importerId);
  if (!match || !importer) return null;
  const wanted = new Set(match[1]!.split(',').map(Number));
  const records = parseCsvRecords(decodeText(content).text);
  const header = records[findImporterHeaderIndex(records, importer)];
  if (!header) return null;
  const rows = records.filter((row) => row.line > header.line && wanted.has(row.line));
  if (rows.length !== wanted.size) return null;
  return { header: header.fields, rows };
}

type EarlierSourceEvent = { id: string; sourceRef?: string | null | undefined };

const stableTradeIds = new Set([
  binanceUsCsv.id,
  geminiCsv.id,
  gmoCoinCsv.id,
  bitbankBrokerageCsv.id,
  bitbankExecutionCsv.id,
  bitTradeBrokerageCsv.id,
  bitTradeExchangeCsv.id,
  sbiTradeReport.id,
]);

export function canLinkImportWarning(importerId: string, code: string): boolean {
  if (stableTradeIds.has(importerId))
    return (
      code === 'unrecognized_row' ||
      code === 'invalid_number' ||
      code === 'invalid_timestamp' ||
      (code === 'unsupported_type' &&
        (importerId === geminiCsv.id ||
          importerId === binanceUsCsv.id ||
          importerId === bitbankBrokerageCsv.id ||
          importerId === bitbankExecutionCsv.id ||
          importerId === bitTradeBrokerageCsv.id ||
          importerId === bitTradeExchangeCsv.id ||
          importerId === sbiTradeReport.id))
    );
  if (importerId === jpIndustryStandardCsv.id)
    return code === 'invalid_number' || code === 'unrecognized_row';
  if (importerId === bitflyerCsv.id)
    return code === 'unsupported_type' || code === 'unrecognized_row';
  return (
    importerId === coinbaseCsv.id && (code === 'unrecognized_row' || code === 'invalid_number')
  );
}

/** Gemini, Binance.US, GMO, bitbank, BitTrade and SBI transaction IDs survive statement changes. Other formats require the original file and line. */
export async function linkEarlierImportEntries<W extends { line: number | null; code: string }>(
  {
    warnings,
    priorEventIdsByLine,
    importer = bitflyerCsv,
  }: {
    importer?: { id: string };
    warnings: W[];
    priorEventIdsByLine?: ImportResult['priorEventIdsByLine'];
  },
  findEntries: (
    ids: string[],
    match: 'execution' | 'source_row',
  ) => EarlierSourceEvent[] | Promise<EarlierSourceEvent[]>,
): Promise<(W & { previousEventIds?: string[] })[]> {
  if (!priorEventIdsByLine?.size) return warnings;
  const candidates = new Set<string>();
  for (const { line, code } of warnings) {
    if (line !== null && canLinkImportWarning(importer.id, code))
      for (const id of priorEventIdsByLine.get(line) ?? []) candidates.add(id);
  }
  if (!candidates.size) return warnings;
  const match = stableTradeIds.has(importer.id) ? 'execution' : 'source_row';
  const existing = new Map(
    (await findEntries([...candidates], match)).map(({ id, sourceRef }) => [id, sourceRef]),
  );
  return warnings.map((warning) => {
    if (warning.line === null || !canLinkImportWarning(importer.id, warning.code)) return warning;
    const ids = priorEventIdsByLine
      .get(warning.line)
      ?.filter((id) =>
        match === 'execution' ? existing.has(id) : existing.get(id) === `line ${warning.line}`,
      );
    return ids?.length ? { ...warning, previousEventIds: ids } : warning;
  });
}

export {
  compareBrokerStatements,
  type StatementDifference,
  type StatementField,
} from './statement-diff';
