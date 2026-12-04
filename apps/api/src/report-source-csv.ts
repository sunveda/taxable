import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { csvImporters, decodeText, findHeaderIndex, parseCsvRecords } from '@svdt/importers';
import { SavedSourceRows } from './schemas';

export function checkSourceCsv(evidence: unknown, bytes: Uint8Array) {
  const parsed = SavedSourceRows.safeParse(evidence);
  if (!parsed.success || !parsed.data.sourceRows.rows.length)
    throw new Error('Expected exported source evidence with at least one CSV row.');
  const { sha256, sourceRows } = parsed.data;
  if (hash('sha256', bytes) !== sha256)
    throw new Error('CSV SHA-256 does not match the source evidence.');

  const records = parseCsvRecords(decodeText(bytes).text);
  const header = csvImporters
    .map(({ requiredColumns }) => records[findHeaderIndex(records, requiredColumns)])
    .find((record) => record && isDeepStrictEqual(record.fields, sourceRows.header));
  if (!header) throw new Error('Archived CSV header does not match the original file.');

  const lines = new Set(sourceRows.rows.map(({ line }) => line));
  const matching = records.filter(({ line }) => line > header.line && lines.has(line));
  if (!isDeepStrictEqual(matching, sourceRows.rows))
    throw new Error('Archived CSV lines or fields do not match the original file.');
  return {
    sha256,
    rowCount: matching.length,
    recordStartLines: matching.map((record) => record.line),
  };
}
