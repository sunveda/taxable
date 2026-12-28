import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  bitflyerAssetLockReviews,
  jpIncreaseReviews,
  coinbaseConversionReviewLines,
  coinbaseDuplicateColumns,
  coinbaseMissingValuationCurrencyLines,
  coinbaseUnitConflictReviews,
  csvImporters,
  decodeText,
  findHeaderIndex,
  firstExtraColumn,
  parseCsvRecords,
} from '@svdt/importers';
import { SavedSourceRows } from './schemas';

export function checkSourceCsv(evidence: unknown, bytes: Uint8Array, expectedImporterId?: string) {
  const parsed = SavedSourceRows.safeParse(evidence);
  if (!parsed.success || !parsed.data.sourceRows.rows.length)
    throw new Error('Expected exported source evidence with at least one CSV row.');
  const { sha256, sourceRows } = parsed.data;
  if (hash('sha256', bytes) !== sha256)
    throw new Error('CSV SHA-256 does not match the source evidence.');

  const recordedImporterId = parsed.data.importerId;
  if (
    expectedImporterId !== undefined &&
    recordedImporterId !== undefined &&
    expectedImporterId !== recordedImporterId
  )
    throw new Error('The recorded importer differs from the expected importer.');
  const importerId = expectedImporterId ?? recordedImporterId;
  const candidates =
    importerId === undefined
      ? csvImporters
      : csvImporters.filter((format) => format.id === importerId);
  if (!candidates.length) throw new Error('Unknown CSV importer in the source evidence check.');

  const records = parseCsvRecords(decodeText(bytes).text);
  const header = candidates
    .map(({ requiredColumns }) => records[findHeaderIndex(records, requiredColumns)])
    .find((record) => record && isDeepStrictEqual(record.fields, sourceRows.header));
  if (!header) throw new Error('Archived CSV header does not match the original file.');

  const lines = new Set(sourceRows.rows.map(({ line }) => line));
  const matching = records.filter(({ line }) => line > header.line && lines.has(line));
  if (!isDeepStrictEqual(matching, sourceRows.rows))
    throw new Error('Archived CSV lines or fields do not match the original file.');
  const repeated = coinbaseDuplicateColumns(importerId, header.fields);
  const reviewWarnings = [
    ...matching.flatMap(({ line, fields }) => {
      const column = firstExtraColumn(fields, header.fields.length);
      return column === undefined
        ? []
        : [
            {
              line,
              code: 'csv_extra_values',
              message: `Column ${column} contains a value beyond the CSV header. Check for missing headings or unquoted commas and compare the recorded quantities and fees with the original file.`,
            },
          ];
    }),
    ...(repeated.length
      ? [
          {
            line: header.line,
            code: 'coinbase_duplicate_columns',
            message: `Repeated Coinbase CSV headings (${repeated.join(', ')}). Compare the values in those columns with the original Coinbase record.`,
          },
        ]
      : []),
    ...coinbaseConversionReviewLines(importerId, sourceRows).map((line) => ({
      line,
      code: 'coinbase_conversion_note',
      message:
        'The conversion note is ambiguous. Check the assets and quantities against the original Coinbase record.',
    })),
    ...coinbaseMissingValuationCurrencyLines(importerId, sourceRows).map((line) => ({
      line,
      code: 'coinbase_missing_valuation_currency',
      message:
        'The source row gives a subtotal or unit price without a price currency. Check the currency against the original Coinbase record.',
    })),
    ...coinbaseUnitConflictReviews(importerId, sourceRows).map(({ line, message }) => ({
      line,
      code: 'coinbase_amount_unit_conflict',
      message,
    })),
    ...jpIncreaseReviews(importerId, sourceRows).map(({ line, code }) => ({
      line,
      code,
      message:
        code === 'jp_ambiguous_increase'
          ? 'Multiple increase columns include a negative amount. Check the original columns and any fee.'
          : 'The increase quantity is negative. Check whether it was recorded as a positive credit and review any fee.',
    })),
    ...bitflyerAssetLockReviews(importerId, sourceRows).map(({ line, code }) => ({
      line,
      code,
      message:
        code === 'bitflyer_ambiguous_remarks'
          ? 'This row has multiple remarks columns and an AssetLock marker. Compare the row with the original bitFlyer record before classifying the movement or fee.'
          : 'This bitFlyer AssetLock movement needs review. Check its ledger classification and any fee.',
    })),
  ].sort((a, b) => a.line - b.line);
  return {
    sha256,
    ...(importerId !== undefined ? { importerId } : {}),
    rowCount: matching.length,
    recordStartLines: matching.map((record) => record.line),
    ...(reviewWarnings.length && { reviewWarnings }),
  };
}
