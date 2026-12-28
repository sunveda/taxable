import type { ImportSummary } from './api-types';

interface HistoryFilters {
  account: string;
  search: string;
  warningsOnly: boolean;
  noWritesOnly: boolean;
  conflictsOnly?: boolean;
}

function comparable(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

export function matchImportHistory<T extends { receipt: ImportSummary }>(
  imports: readonly T[],
  { account, search, warningsOnly, noWritesOnly, conflictsOnly }: HistoryFilters,
) {
  const term = comparable(search).trim();
  const filtered = imports.filter(
    ({ receipt }) =>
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
    ...(term && { searchApplied: true }),
  };
  return { filtered, filters };
}
