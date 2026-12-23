import {
  AmbiguousFormatError,
  CsvInputError,
  UnknownFormatError,
  csvImporters,
  decodeText,
  importCsv,
  type ImportResult,
  type WarningCode,
} from '@svdt/importers';
import { importAccount, maxImportBytes } from './upload-limits';

export interface PreviewInput {
  file: File | null;
  account: string;
  importerId: string;
}

interface WarningGroup {
  code: WarningCode;
  count: number;
  examples: (number | null)[];
}

interface RepeatLocation {
  line: number | null;
  firstLine: number | null;
}

// Grouped transactions can span multiple records. Use the first referenced record only.
function startLine(ref?: string) {
  const match = /^lines? ([1-9]\d*)(?:,|$)/.exec(ref ?? '');
  const line = Number(match?.[1]);
  return Number.isSafeInteger(line) ? line : null;
}

export function locateImportIssues({
  events,
  warnings,
}: Pick<ImportResult, 'events' | 'warnings'>) {
  const first = new Map<string, number | null>();
  const repeatExamples: RepeatLocation[] = [];
  let repeats = 0;
  // Only internal codes and numeric positions leave the worker. Never copy a cell or message.
  const rows = warnings.map(({ code, line }) => `${code},${line ?? ''},`);
  for (const event of events) {
    const line = startLine(event.sourceRef);
    const firstLine = first.get(event.id);
    if (firstLine === undefined) {
      first.set(event.id, line);
      continue;
    }
    repeats++;
    if (repeatExamples.length < 5) repeatExamples.push({ line, firstLine });
    rows.push(`repeated_id,${line ?? ''},${firstLine ?? ''}`);
  }
  return {
    repeats,
    repeatExamples,
    issueFile: rows.length
      ? new Blob(['issue,source_line,first_id_line\r\n', rows.join('\r\n'), '\r\n'], {
          type: 'text/csv;charset=utf-8',
        })
      : null,
  };
}

export type CsvPreview =
  | {
      ok: false;
      error:
        | 'noFile'
        | 'badAccount'
        | 'tooLarge'
        | 'unknownFormat'
        | 'ambiguousFormat'
        | 'duplicateColumn'
        | 'unclosedQuote'
        | 'checkFailed';
      line?: number;
      matches?: string[];
      selected?: { name: string; requiredColumns: readonly string[] };
    }
  | {
      ok: true;
      name: string;
      verified: boolean;
      encoding: string;
      stats: { rows: number; imported: number; skipped: number };
      events: number;
      repeats: number;
      repeatExamples: RepeatLocation[];
      issueFile: Blob | null;
      warnings: WarningGroup[];
    };

// Keep the visible summary bounded and prepare the optional file in the worker.
export async function previewImport({
  file,
  account,
  importerId,
}: PreviewInput): Promise<CsvPreview> {
  if (!file?.size) return { ok: false, error: 'noFile' };
  const accountId = account.trim();
  if (!importAccount.test(accountId)) return { ok: false, error: 'badAccount' };
  if (file.size > maxImportBytes) return { ok: false, error: 'tooLarge' };
  try {
    const { text, encoding } = decodeText(new Uint8Array(await file.arrayBuffer()));
    const parsed = importCsv(text, { accountId, ...(importerId ? { importerId } : {}) });
    const groups = new Map<WarningCode, WarningGroup>();
    for (const { code, line } of parsed.warnings) {
      const group: WarningGroup = groups.get(code) ?? { code, count: 0, examples: [] };
      group.count++;
      if (group.examples.length < 5 && !group.examples.includes(line)) group.examples.push(line);
      groups.set(code, group);
    }
    return {
      ok: true,
      name: parsed.importer.name,
      verified: parsed.importer.format.status === 'verified',
      encoding,
      stats: parsed.stats,
      events: parsed.events.length,
      ...locateImportIssues(parsed),
      warnings: [...groups.values()],
    };
  } catch (cause) {
    if (cause instanceof CsvInputError)
      return {
        ok: false,
        line: cause.line,
        error: cause.code === 'duplicate_csv_column' ? 'duplicateColumn' : 'unclosedQuote',
      };
    if (cause instanceof UnknownFormatError) {
      const selected = csvImporters.find((format) => format.id === importerId);
      return {
        ok: false,
        error: 'unknownFormat',
        ...(selected && {
          selected: { name: selected.name, requiredColumns: selected.requiredColumns },
        }),
      };
    }
    if (cause instanceof AmbiguousFormatError)
      return {
        ok: false,
        error: 'ambiguousFormat',
        matches: csvImporters
          .filter((i) => cause.matchingImporterIds.includes(i.id))
          .map((i) => i.name),
      };
    return { ok: false, error: 'checkFailed' };
  }
}
