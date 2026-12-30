import { fiatCurrency, type AssetAmount, type LedgerEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import {
  assertUniqueColumns,
  extraValuesWarning,
  normalizeHeader,
  toTable,
  type CsvTable,
} from '../csv';
import type { CsvImporter, ImportContext, ImportResult, ImportWarning } from '../types';
import { parseAmount, parseNumericCell, parseTimestamp, RowIds } from '../values';
import { countLines } from './canonical';

/**
 * Coinbase (retail) "Transaction history" CSV.
 *
 * Header (current format):
 *   ID, Timestamp, Transaction Type, Asset, Quantity Transacted, Price Currency,
 *   Price at Transaction, Subtotal, Total (inclusive of fees and/or spread),
 *   Fees and/or Spread, Notes
 * preceded by preamble lines (user name, id).
 *
 * Transaction-type labels have changed over time ("Advance"/"Advanced Trade",
 * "Reward"/"Rewards Income"), so we accept known variants and warn on anything else.
 */
const BUY = new Set(['buy', 'advanced trade buy', 'advance trade buy']);
const SELL = new Set(['sell', 'advanced trade sell', 'advance trade sell']);
const STAKING = new Set(['staking income', 'inflation reward']);
const REWARD = new Set(['rewards income', 'reward income']);
const AIRDROP = new Set(['learning reward', 'coinbase earn']);
const INCOME_AND_MOVEMENT_TYPES = new Set([
  ...STAKING,
  ...REWARD,
  ...AIRDROP,
  'send',
  'withdrawal',
  'receive',
  'deposit',
]);
// A conversion identifies its assets in Notes.
const ASSET_COLUMN_TYPES = new Set([...BUY, ...SELL, ...INCOME_AND_MOVEMENT_TYPES]);
/** Movements inside Coinbase that don't change what the user holds. */
const INTERNAL = new Set([
  'pro deposit',
  'pro withdrawal',
  'exchange deposit',
  'exchange withdrawal',
  'retail staking transfer',
  'retail unstaking transfer',
  'retail eth2 deprecation',
]);

const CONVERT_NOTE = /^Converted\s+(\S+)\s+(\S+)\s+to\s+(\S+)\s+(\S+)$/i;
const CONVERT_QUANTITY = /^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)$/;

function splitCoinbaseAmount(raw = '') {
  const text = raw.trimEnd();
  const suffix = /\s([A-Za-z0-9]+)$/.exec(text);
  const unit = suffix?.[1];
  // A trailing thousands group can include an exponent, as in "1 234e2".
  if (suffix && unit && /[A-Za-z]/.test(unit) && !/^\d*e\d+$/i.test(unit))
    return { numericText: text.slice(0, suffix.index), unit };
  return { numericText: text, unit: undefined };
}

// The cross-export review compares explicit subtotals only. A missing fee
// cannot establish that the history recorded zero fees.
export function comparisonTrade(cells: Record<string, string>) {
  const type = cells['Transaction Type']?.toLowerCase() ?? '';
  const side = BUY.has(type) ? 'BUY' : SELL.has(type) ? 'SELL' : null;
  const asset = normalizeTicker(cells['Asset'] ?? '');
  if (!side) return 'type' as const;
  if (!asset || isFiatTicker(asset)) return 'asset' as const;
  if (normalizeTicker(cells['Price Currency'] ?? '') !== 'fiat:USD') return 'quote' as const;
  if (coinbaseUnitConflicts(cells).length) return 'units' as const;
  const time = parseTimestamp(cells.Timestamp, 'Z');
  const quantity = parseCoinbaseAmount(cells['Quantity Transacted'])?.abs();
  const gross = parseCoinbaseAmount(cells.Subtotal)?.abs();
  const rawFee = cells['Fees and/or Spread'];
  const fee = rawFee ? parseCoinbaseAmount(rawFee)?.abs() : undefined;
  if (!time) return 'time' as const;
  if (!quantity?.gt(0)) return 'quantity' as const;
  if (!gross?.gt(0)) return 'subtotal' as const;
  if (rawFee && !fee) return 'fee' as const;
  if ([quantity, gross, fee].some((v) => v && (!v.isFinite() || v.e >= 40 || v.dp() > 40)))
    return 'range' as const;
  return { time, asset, side, quantity, gross, fee };
}

function parseCoinbaseAmount(raw: string | undefined) {
  return parseNumericCell(splitCoinbaseAmount(raw).numericText);
}

function matchesAmountCode(code: string, asset: string): boolean {
  const fiat = fiatCurrency(asset);
  return fiat ? code.toUpperCase() === fiat : normalizeTicker(code) === asset;
}

function conversionQuantity(raw: string) {
  if (!CONVERT_QUANTITY.test(raw)) return null;
  const quantity = parseAmount(raw);
  return quantity?.greaterThan(0) ? quantity : null;
}

function parseConversionNote(
  note: string,
): { problem: 'syntax' | 'sent' | 'received' } | { sent: AssetAmount; received: AssetAmount } {
  const match = CONVERT_NOTE.exec(note.trim());
  if (!match) return { problem: 'syntax' };
  const sent = conversionQuantity(match[1]!);
  if (!sent) return { problem: 'sent' };
  const received = conversionQuantity(match[3]!);
  if (!received) return { problem: 'received' };
  return {
    sent: { asset: normalizeTicker(match[2]!), quantity: sent.toFixed() },
    received: { asset: normalizeTicker(match[4]!), quantity: received.toFixed() },
  };
}

type SourceRows = { header: string[]; rows: { line: number; fields: string[] }[] };

/** Identify retained Coinbase rows whose conversion note cannot substantiate the trade. */
export function coinbaseConversionReviewLines(
  importerId: string | undefined,
  source: SourceRows,
): number[] {
  if (importerId !== coinbaseCsv.id) return [];
  const header = source.header.map(normalizeHeader);
  const type = header.indexOf('Transaction Type');
  const notes = header.indexOf('Notes');
  if (
    type < 0 ||
    notes < 0 ||
    type !== header.lastIndexOf('Transaction Type') ||
    notes !== header.lastIndexOf('Notes')
  )
    return [];
  return source.rows
    .filter(
      ({ fields }) =>
        fields[type]?.trim().toLowerCase() === 'convert' &&
        'problem' in parseConversionNote(fields[notes] ?? ''),
    )
    .map(({ line }) => line);
}

export function coinbaseMissingValuationCurrencyLines(
  importerId: string | undefined,
  source: SourceRows,
): number[] {
  if (importerId !== coinbaseCsv.id) return [];
  const header = source.header.map(normalizeHeader);
  const column = (name: string) => {
    const index = header.indexOf(name);
    return index === header.lastIndexOf(name) ? index : -1;
  };
  const type = column('Transaction Type');
  const asset = column('Asset');
  const currency = column('Price Currency');
  const subtotal = column('Subtotal');
  const price = column('Price at Transaction');
  if (type < 0 || asset < 0 || currency < 0 || (subtotal < 0 && price < 0)) return [];
  return source.rows
    .filter(({ fields }) => {
      const kind = fields[type]?.trim().toLowerCase() ?? '';
      const ticker = fields[asset]?.trim();
      if (!ticker || !INCOME_AND_MOVEMENT_TYPES.has(kind)) return false;
      if ((kind === 'deposit' || kind === 'withdrawal') && isFiatTicker(ticker)) return false;
      return (
        !fields[currency]?.trim() && Boolean(fields[subtotal]?.trim() || fields[price]?.trim())
      );
    })
    .map(({ line }) => line);
}

const requiredColumns = [
  'Timestamp',
  'Transaction Type',
  'Asset',
  'Quantity Transacted',
  'Price Currency',
];
const coinbaseColumns = new Set([
  ...requiredColumns,
  'ID',
  'Price at Transaction',
  'Subtotal',
  'Fees and/or Spread',
  'Notes',
]);

/** Older imports can retain multiple columns with the same recognized heading. */
export function coinbaseDuplicateColumns(
  importerId: string | undefined,
  header: string[],
): string[] {
  if (importerId !== coinbaseCsv.id) return [];
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const name of header.map(normalizeHeader)) {
    if (!coinbaseColumns.has(name)) continue;
    if (seen.has(name)) repeated.add(name);
    seen.add(name);
  }
  return [...repeated];
}

type UnitConflict = {
  field: string;
  unit: string;
  reference: 'Asset' | 'Price Currency' | 'Notes';
  expected: string[];
};

function unitConflictMessage({ field, unit, reference, expected }: UnitConflict): string {
  return reference === 'Notes'
    ? `${field} states ${unit} but the conversion in Notes requires ${expected.join(' or ')}.`
    : `${field} states ${unit} but ${reference} is ${expected[0]}.`;
}

/** Check only units on amounts that contribute to a recorded asset, valuation or fee. */
function coinbaseUnitConflicts(cells: Record<string, string>): UnitConflict[] {
  const type = cells['Transaction Type']?.toLowerCase() ?? '';
  const asset = cells['Asset'] ?? '';
  if (!ASSET_COLUMN_TYPES.has(type) && type !== 'convert') return [];
  if ((type === 'deposit' || type === 'withdrawal') && isFiatTicker(asset)) return [];
  const fiatQuote = fiatCurrency(normalizeTicker(cells['Price Currency'] ?? ''));
  const isTrade = BUY.has(type) || SELL.has(type);
  const issues: UnitConflict[] = [];
  function check(field: string, reference: 'Asset' | 'Price Currency') {
    const { numericText, unit } = splitCoinbaseAmount(cells[field]);
    const expected = cells[reference];
    if (!unit || !expected || matchesAmountCode(unit, normalizeTicker(expected))) return;
    const amount = parseNumericCell(numericText);
    if (amount && !(field === 'Fees and/or Spread' && amount.isZero()))
      issues.push({ field, unit, reference, expected: [expected] });
  }
  const quantityField = 'Quantity Transacted';
  if (type !== 'convert') check(quantityField, 'Asset');
  if (isTrade || type === 'convert') check('Fees and/or Spread', 'Price Currency');
  if (isTrade || fiatQuote)
    check(cells['Subtotal'] ? 'Subtotal' : 'Price at Transaction', 'Price Currency');
  if (type === 'convert' && fiatQuote && !cells['Subtotal']) {
    const { numericText, unit } = splitCoinbaseAmount(cells[quantityField]);
    if (
      unit &&
      parseNumericCell(numericText) &&
      parseCoinbaseAmount(cells['Price at Transaction'])?.gte(0)
    ) {
      const conversion = parseConversionNote(cells['Notes'] ?? '');
      if (!('problem' in conversion)) {
        check(quantityField, 'Asset');
        const expected = [conversion.sent.asset, conversion.received.asset];
        if (!expected.some((ticker) => matchesAmountCode(unit, ticker)))
          issues.push({ field: quantityField, unit, reference: 'Notes', expected });
      }
    }
  }
  return issues;
}

export function coinbaseUnitConflictReviews(importerId: string | undefined, source: SourceRows) {
  if (importerId !== coinbaseCsv.id) return [];
  const table = toTable([{ line: 0, fields: source.header }, ...source.rows], requiredColumns, 1);
  if (!table) return [];
  const repeated = coinbaseDuplicateColumns(importerId, source.header);
  if (repeated.includes('Transaction Type')) return [];
  return table.rows.flatMap(({ cells, line, hasExtraValues }) => {
    if (hasExtraValues) return [];
    const type = cells['Transaction Type']?.toLowerCase();
    // A potentially fiat deposit or withdrawal may have been intentionally skipped.
    if ((type === 'deposit' || type === 'withdrawal') && repeated.includes('Asset')) return [];
    for (const column of repeated) delete cells[column];
    // An ambiguous subtotal cannot establish that the fallback unit price was used.
    if (repeated.includes('Subtotal')) delete cells['Price at Transaction'];
    return coinbaseUnitConflicts(cells).map((issue) => ({
      line,
      ...issue,
      message: unitConflictMessage(issue),
    }));
  });
}

export const coinbaseCsv: CsvImporter = {
  id: 'coinbase.transactions.csv.v2',
  name: 'Coinbase transaction history (CSV)',
  markets: ['us'],
  format: {
    status: 'unverified',
    sources: [
      'Header as reported in https://gitlab.com/c1560/cryptofiscafacile/-/issues/595',
      'Type labels per BittyTax changelog (https://github.com/BittyTax/BittyTax/blob/master/CHANGELOG.md)',
    ],
    notes: 'Needs anonymized real exports before enabling. Convert rows rely on the Notes text.',
  },
  requiredColumns,
  parse(table: CsvTable, ctx: ImportContext): ImportResult {
    assertUniqueColumns(table, coinbaseColumns, 'Coinbase');

    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    let skipped = 0;
    const accountId = ctx.accountId;
    // Rows without an ID get a content hash, which stays stable across overlapping exports
    // (a position-based id would change and duplicate the transaction on re-import).
    const rowIds = new RowIds(`coinbase:${accountId}`);

    table.rows.forEach(({ line, cells, hasExtraValues }) => {
      const warn = (code: ImportWarning['code'], message: string): void => {
        warnings.push({ line, code, message });
      };
      const timestamp = parseTimestamp(cells['Timestamp'], 'Z');
      if (!timestamp)
        return warn('invalid_timestamp', `Unreadable timestamp "${cells['Timestamp'] ?? ''}".`);
      const type = (cells['Transaction Type'] ?? '').trim();
      const t = type.toLowerCase();
      const assetRaw = cells['Asset'] ?? '';
      const asset = normalizeTicker(assetRaw);
      if (!asset && ASSET_COLUMN_TYPES.has(t))
        return warn('unrecognized_row', `${type} row needs an Asset.`);
      const qty = parseCoinbaseAmount(cells['Quantity Transacted'])?.abs();
      const priceCurrency = (cells['Price Currency'] ?? '').trim();
      const price = parseCoinbaseAmount(cells['Price at Transaction']);
      const subtotal = parseCoinbaseAmount(cells['Subtotal'])?.abs() ?? null;
      if (!qty) return warn('invalid_number', 'Quantity Transacted is missing or not a number.');
      const id = cells['ID'] ? `coinbase:${accountId}:${cells['ID']}` : rowIds.next(cells);
      if (hasExtraValues) {
        priorEventIdsByLine.set(line, [id]);
        warnings.push(extraValuesWarning(line));
        return;
      }
      const sourceRef = `line ${line}`;

      // Market value of the row in the price currency, when that is fiat.
      const rowValue = subtotal ?? (price ? qty.times(price) : null);
      const base = { asset, quantity: qty.toFixed() };

      if (INTERNAL.has(t) || ((t === 'deposit' || t === 'withdrawal') && isFiatTicker(assetRaw))) {
        skipped++;
        return;
      }
      const isBuy = BUY.has(t);
      const isBuyOrSell = isBuy || SELL.has(t);
      const quoteAsset = normalizeTicker(priceCurrency);
      const fiatQuote = fiatCurrency(quoteAsset);
      const [unitConflict] = coinbaseUnitConflicts(cells);
      if (unitConflict) {
        priorEventIdsByLine.set(line, [id]);
        return warn('invalid_number', unitConflictMessage(unitConflict));
      }
      let fee: AssetAmount | undefined;
      if (isBuyOrSell || t === 'convert') {
        const fees = parseCoinbaseAmount(cells['Fees and/or Spread'] || '0');
        if (!fees) return warn('invalid_number', 'Fees and/or Spread is not a number.');
        if (!fees.isZero()) {
          if (!priceCurrency)
            return warn('invalid_number', 'A nonzero Fees and/or Spread needs a Price Currency.');
          fee = { asset: quoteAsset, quantity: fees.abs().toFixed() };
        }
      }
      const feePart = fee ? { fee } : {};
      if (qty.isZero() && ASSET_COLUMN_TYPES.has(t))
        return warn('invalid_number', 'Quantity Transacted must be nonzero.');
      if (isBuyOrSell) {
        if (!priceCurrency) return warn('invalid_number', `${type} row needs a Price Currency.`);
        if (cells['Subtotal'] && !subtotal)
          return warn('invalid_number', 'Subtotal is not a number.');
        if (!rowValue || !rowValue.greaterThan(0))
          return warn(
            'invalid_number',
            subtotal
              ? 'Subtotal must be nonzero.'
              : 'A blank Subtotal needs a positive Price at Transaction.',
          );
        const counter = { asset: quoteAsset, quantity: rowValue.toFixed() };
        events.push(
          isBuy
            ? {
                kind: 'trade',
                id,
                timestamp,
                accountId,
                sent: counter,
                received: base,
                ...feePart,
                sourceRef,
              }
            : {
                kind: 'trade',
                id,
                timestamp,
                accountId,
                sent: base,
                received: counter,
                ...feePart,
                sourceRef,
              },
        );
        return;
      }
      const incomeType = STAKING.has(t)
        ? 'staking'
        : REWARD.has(t)
          ? 'other'
          : AIRDROP.has(t)
            ? 'airdrop'
            : null;
      const isWithdrawal = t === 'send' || t === 'withdrawal';
      const isDeposit = t === 'receive' || t === 'deposit';
      if (!incomeType && !isWithdrawal && !isDeposit && t !== 'convert')
        return warn(
          'unknown_type',
          `Unknown Coinbase transaction type "${type}"; row not imported.`,
        );

      if (
        t !== 'convert' &&
        !priceCurrency &&
        (cells['Subtotal'] || cells['Price at Transaction'])
      ) {
        priorEventIdsByLine.set(line, [id]);
        return warn(
          'invalid_number',
          'A stated Subtotal or Price at Transaction needs a Price Currency.',
        );
      }
      if (fiatQuote) {
        if (cells['Subtotal'] && !subtotal)
          return warn('invalid_number', 'Subtotal is not a number.');
        if (!subtotal && cells['Price at Transaction'] && (!price || price.lessThan(0)))
          return warn('invalid_number', 'Price at Transaction must be a non-negative number.');
      }
      const valued = (a: AssetAmount): AssetAmount =>
        rowValue && fiatQuote
          ? { ...a, value: { amount: rowValue.toFixed(), currency: fiatQuote } }
          : a;
      if (t === 'convert') {
        const conversion = parseConversionNote(cells['Notes'] ?? '');
        if ('problem' in conversion) {
          priorEventIdsByLine.set(line, [id]);
          if (conversion.problem === 'syntax')
            return warn(
              'unrecognized_row',
              'Convert row: Notes must describe one conversion as "Converted X A to Y B".',
            );
          return warn(
            'invalid_number',
            `Convert row: the ${conversion.problem} amount in Notes must be positive. Use a decimal point and commas only for thousands.`,
          );
        }
        events.push({
          kind: 'trade',
          id,
          timestamp,
          accountId,
          sent: conversion.sent,
          received: valued(conversion.received),
          ...feePart,
          sourceRef,
        });
        return;
      }
      if (isWithdrawal) {
        events.push({
          kind: 'external_withdrawal',
          id,
          timestamp,
          accountId,
          sent: valued(base),
          sourceRef,
        });
        return;
      }
      if (isDeposit) {
        events.push({
          kind: 'external_deposit',
          id,
          timestamp,
          accountId,
          received: valued(base),
          sourceRef,
        });
        return;
      }
      if (incomeType) {
        events.push({
          kind: 'income',
          id,
          timestamp,
          accountId,
          incomeType,
          received: valued(base),
          sourceRef,
        });
        return;
      }
    });

    return {
      events,
      warnings,
      priorEventIdsByLine,
      stats: {
        rows: table.rows.length,
        imported: table.rows.length - skipped - countLines(warnings),
        skipped,
      },
    };
  },
};
