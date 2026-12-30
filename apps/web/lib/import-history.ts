import type { ImportSummary } from './api-types';

interface HistoryFilters {
  account: string;
  search: string;
  warningsOnly: boolean;
  noWritesOnly: boolean;
  conflictsOnly?: boolean;
  csvSha256?: string;
}

function comparable(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

export function matchImportHistory<T extends { receipt: ImportSummary; sha256?: string }>(
  imports: readonly T[],
  { account, search, warningsOnly, noWritesOnly, conflictsOnly, csvSha256 }: HistoryFilters,
) {
  const term = comparable(search).trim();
  const filtered = imports.filter(
    ({ receipt, sha256 }) =>
      (csvSha256 === undefined || (csvSha256.length === 64 && sha256 === csvSha256)) &&
      (!account || receipt.accountName === account) &&
      (!warningsOnly || receipt.warningCount > 0) &&
      (!noWritesOnly || receipt.upserted === 0) &&
      (!conflictsOnly || (receipt.writeDetails?.conflictCount ?? 0) > 0) &&
      (!term ||
        [receipt.filename, receipt.id, receipt.importerId].some(
          (field) => field !== null && comparable(field).includes(term),
        )),
  );

  // A pasted search can include private text unrelated to the receipts.
  const filters = {
    accountName: account || null,
    warningsOnly,
    ...(noWritesOnly && { noWritesOnly }),
    ...(conflictsOnly && { conflictsOnly }),
    ...(csvSha256 !== undefined && { csvChecksumApplied: true }),
    ...(term && { searchApplied: true }),
  };
  return { filtered, filters };
}
