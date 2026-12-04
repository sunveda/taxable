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

interface BrokerWorksheetSources {
  statementIds: readonly string[];
  statementEvidence?:
    readonly { id: string; sha256: string; replacedBy: string | null }[] | undefined;
}

/** Current upload digests, or null if the saved correction schedule contradicts itself. */
export function currentStatementChecksums(worksheet: BrokerWorksheetSources | undefined) {
  const checksums = new Map<string, string>();
  if (!worksheet) return checksums;
  if (!Array.isArray(worksheet.statementIds)) return null;
  const current = new Set(worksheet.statementIds);
  if (current.size !== worksheet.statementIds.length) return null;
  if (worksheet.statementEvidence === undefined) return checksums;
  if (!Array.isArray(worksheet.statementEvidence)) return null;
  const seen = new Set<string>();
  for (const item of worksheet.statementEvidence) {
    if (!item) return null;
    const { id, sha256, replacedBy } = item;
    if (seen.has(id) || !/^[0-9a-f]{64}$/.test(sha256)) return null;
    seen.add(id);
    if (replacedBy === null) {
      if (!current.has(id)) return null;
      checksums.set(id, sha256);
    } else if (current.has(id) || !current.has(replacedBy)) {
      return null;
    }
  }
  if (checksums.size !== worksheet.statementIds.length) return null;
  return checksums;
}

export interface BrokerReportSources {
  reconciliation?:
    | {
        statementId: string;
        accountName: string;
        statementSha256?: string | undefined;
      }
    | undefined;
  unreportedSalesWorksheet?: (BrokerWorksheetSources & { accountName: string }) | undefined;
}

interface SelectedBrokerSource {
  accountName: string;
  sha256: string | undefined;
  conflict?: 'account' | 'checksum';
}

/** Index the uploads selected by a saved report, including older selections without a digest. */
export function selectedBrokerSources({
  reconciliation,
  unreportedSalesWorksheet: worksheet,
}: BrokerReportSources) {
  const checksums = currentStatementChecksums(worksheet);
  if (!checksums) return null;
  const sources = new Map<string, SelectedBrokerSource>();
  if (worksheet) {
    for (const id of worksheet.statementIds) {
      sources.set(id, { accountName: worksheet.accountName, sha256: checksums.get(id) });
    }
  }
  if (reconciliation) {
    const { statementId, accountName, statementSha256 } = reconciliation;
    // A reconciliation can explicitly select an upload superseded only in the account worksheet.
    const recorded = worksheet?.statementEvidence?.find((item) => item.id === statementId);
    const worksheetSha256 = recorded?.sha256;
    const inWorksheet = recorded !== undefined || sources.has(statementId);
    const source: SelectedBrokerSource = {
      accountName,
      sha256: statementSha256 ?? worksheetSha256,
    };
    if (inWorksheet && worksheet?.accountName !== accountName) source.conflict = 'account';
    else if (worksheetSha256 && statementSha256 && worksheetSha256 !== statementSha256)
      source.conflict = 'checksum';
    sources.set(statementId, source);
  }
  return sources;
}
