import { csvImporters, decodeText, parseCsvRecords, toTable } from '@svdt/importers';

import { MAX_BYTES } from '../../lib/import-limits';

export type SourceRequest = { file: File; sha256: string; importerId: string; lines: number[] };
export type SourceResult =
  | { status: 'verifiedFile'; header: string[]; rows: Map<number, string[]> }
  | { status: 'wrongFile' | 'sourceReadError' | 'tooLarge' };

async function inspect({ file, sha256, importerId, lines }: SourceRequest): Promise<SourceResult> {
  // The import API accepts at most 4 MiB. Reject larger files before reading them into memory.
  if (file.size > MAX_BYTES) return { status: 'tooLarge' };
  const bytes = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (sha256 !== hex) return { status: 'wrongFile' };
  const records = parseCsvRecords(decodeText(new Uint8Array(bytes)).text);
  const importer = csvImporters.find((item) => item.id === importerId);
  const header = importer && toTable(records.slice(0, 15), importer.requiredColumns)?.header;
  const selected = new Set(lines);
  const rows = new Map<number, string[]>();
  for (const record of records) {
    if (selected.has(record.line)) rows.set(record.line, record.fields);
  }
  return { status: 'verifiedFile', header: header ?? [], rows };
}

self.onmessage = async ({ data }: MessageEvent<SourceRequest>) => {
  try {
    self.postMessage(await inspect(data));
  } catch {
    self.postMessage({ status: 'sourceReadError' } satisfies SourceResult);
  }
};
