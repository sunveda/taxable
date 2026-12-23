import {
  AmbiguousFormatError,
  CsvInputError,
  UnknownFormatError,
  csvImporters,
  decodeText,
  importCsv,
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
      warnings: WarningGroup[];
    };

// Send back bounded counts and source positions only. Parser messages can contain CSV values.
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
    const ids = new Set(parsed.events.map((event) => event.id));
    return {
      ok: true,
      name: parsed.importer.name,
      verified: parsed.importer.format.status === 'verified',
      encoding,
      stats: parsed.stats,
      events: parsed.events.length,
      repeats: parsed.events.length - ids.size,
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
