import { decodeText } from './text';
import { findHeaderIndex, parseCsvRecords, toTable } from './csv';
import { canonicalCsv } from './formats/canonical';
import { coinbaseCsv } from './formats/coinbase';
import { bitflyerCsv, jpIndustryStandardCsv } from './formats/japan';
import { krakenLedgersCsv } from './formats/kraken';
import type { CsvImporter, ImportContext, ImportResult } from './types';

export * from './types';
export { bitflyerAssetLockLines } from './formats/japan';
export { decodeText };
export {
  matchTransfers,
  reportTransferMatches,
  type MatchOptions,
  type TransferMatch,
} from './match-transfers';
export {
  findHeaderIndex,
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
  krakenLedgersCsv,
  jpIndustryStandardCsv,
  bitflyerCsv,
];

export class UnknownFormatError extends Error {
  constructor() {
    super(
      'Unrecognized CSV format. Convert it to the svdt canonical CSV (docs/spec/canonical-csv.md).',
    );
    this.name = 'UnknownFormatError';
  }
}

export interface DetectedImport extends ImportResult {
  importer: Pick<CsvImporter, 'id' | 'name' | 'format'>;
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
  const records = parseCsvRecords(text, { legacyIdLines: true });
  const candidates = ctx.importerId
    ? csvImporters.filter((i) => i.id === ctx.importerId)
    : csvImporters;
  let chosen: { importer: CsvImporter; table: NonNullable<ReturnType<typeof toTable>> } | null =
    null;
  for (const importer of candidates) {
    const table = toTable(records, importer.requiredColumns);
    if (!table) continue;
    if (!chosen || importer.requiredColumns.length > chosen.importer.requiredColumns.length)
      chosen = { importer, table };
  }
  if (!chosen) throw new UnknownFormatError();
  const { importer, table } = chosen;
  return {
    importer: { id: importer.id, name: importer.name, format: importer.format },
    ...importer.parse(table, ctx),
  };
}
export {
  checkBrokerStatementRows,
  parseBrokerStatement,
  BrokerStatementError,
} from './broker-statement';

export {
  ledgerExportFormat,
  ledgerSelectionFormat,
  writeLedgerSelection,
  writeLedgerCsv,
  type LedgerExportRow,
} from './ledger-export';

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
  const header = records[findHeaderIndex(records, importer.requiredColumns)];
  if (!header) return null;
  const rows = records.filter((row) => row.line > header.line && wanted.has(row.line));
  if (rows.length !== wanted.size) return null;
  return { header: header.fields, rows };
}

/** Return receipt links only when both a historical event ID and its recorded source line match. */
export async function linkEarlierImportEntries(
  { warnings, priorEventIdsByLine }: ImportResult,
  findEntries: (ids: string[]) => Promise<{ id: string; sourceRef?: string | null | undefined }[]>,
): Promise<ImportResult['warnings']> {
  if (!priorEventIdsByLine?.size) return warnings;
  const candidates = Array.from(priorEventIdsByLine.values()).flat();
  const existing = new Map(
    (await findEntries(candidates)).map(({ id, sourceRef }) => [id, sourceRef]),
  );
  return warnings.map((warning) => {
    if (warning.line === null) return warning;
    const ids = priorEventIdsByLine
      .get(warning.line)
      ?.filter((id) => existing.get(id) === `line ${warning.line}`);
    return ids?.length ? { ...warning, previousEventIds: ids } : warning;
  });
}
