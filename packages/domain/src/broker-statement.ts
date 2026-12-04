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
  if (worksheet?.statementEvidence === undefined) return checksums;
  const current = new Set(worksheet.statementIds);
  const seen = new Set<string>();
  for (const { id, sha256, replacedBy } of worksheet.statementEvidence) {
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
