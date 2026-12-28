import {
  fiatCurrency,
  parseInstant,
  type AssetAmount,
  type IncomeType,
  type LedgerEvent,
} from '@svdt/domain';
import { ledgerCsvColumns, ledgerExportFormat, ledgerTextEncoding } from '../ledger-export';
import { normalizeTicker, normalizeValueCurrency } from '../assets';
import { assertUniqueColumns, extraValuesWarning, type CsvTable } from '../csv';
import {
  amountUnits,
  type CsvImporter,
  type ImportContext,
  type ImportResult,
  type ImportWarning,
} from '../types';
import { amountCode, parseAmount, parseTimestamp, RowIds } from '../values';

/**
 * svdt canonical CSV: our own documented format (docs/spec/canonical-csv.md). Users and
 * partners can convert any export into it, so it's the fallback for every exchange.
 */
const INCOME_TYPES: readonly IncomeType[] = [
  'staking',
  'mining',
  'airdrop',
  'interest',
  'hard_fork',
  'other',
];

const canonicalColumns: ReadonlySet<string> = new Set(ledgerCsvColumns);

// Populated transaction fields that the corresponding ledger event cannot retain.
const acquisition = ['cost_basis', 'cost_basis_currency', 'acquired_at'];
const sentLeg = ['sent_asset', 'sent_quantity'];
const receivedLeg = ['received_asset', 'received_quantity'];
const unusedColumnsByType = new Map<string, string[]>([
  ['trade', [...acquisition, 'to_account', 'income_type']],
  ['transfer', [...acquisition, ...receivedLeg, 'value', 'value_currency', 'income_type']],
  ['income', [...acquisition, ...sentLeg, 'to_account']],
  ['fee', [...acquisition, ...sentLeg, ...receivedLeg, 'to_account', 'income_type']],
  ['deposit', [...sentLeg, 'to_account', 'income_type']],
  ['withdrawal', [...acquisition, ...receivedLeg, 'to_account', 'income_type']],
]);

export const canonicalCsv = {
  id: 'svdt.canonical.v1',
  name: 'svdt canonical CSV (v1)',
  markets: ['us', 'jp'],
  format: { status: 'verified', sources: ['docs/spec/canonical-csv.md'] },
  requiredColumns: ['timestamp', 'type'],
  parse(
    table: CsvTable,
    ctx: ImportContext,
    purpose: 'import' | 'identify_archived_fees' = 'import',
  ): ImportResult {
    assertUniqueColumns(table, canonicalColumns, 'canonical');

    const events: LedgerEvent[] = [];
    const pairedWithdrawals = new Set<number>();
    const warnings: ImportWarning[] = [];
    const canonicalSourceRows: NonNullable<ImportResult['canonicalSourceRows']> = [];
    const ids = new RowIds(`canonical:${ctx.accountId}`);
    const unitConflicts: NonNullable<ImportResult['unitConflicts']> = [];
    const generatedIdRows: NonNullable<ImportResult['generatedIdRows']> = [];
    const firstByContent = ctx.trackGeneratedIds ? new Map<string, number>() : null;
    let skipped = 0;

    for (const { line, cells: raw, hasExtraValues } of table.rows) {
      const cells =
        raw['text_encoding'] === ledgerTextEncoding
          ? Object.fromEntries(
              Object.entries(raw).map(([key, value]) => [
                key,
                value.startsWith("'") ? value.slice(1) : value,
              ]),
            )
          : raw;
      const warn = (code: ImportWarning['code'], message: string): void => {
        warnings.push({ line, code, message });
      };
      const timestamp = parseTimestamp(cells['timestamp'], 'Z');
      if (!timestamp) {
        warn('invalid_timestamp', `Unreadable timestamp "${cells['timestamp'] ?? ''}".`);
        continue;
      }
      const exported = cells['ledger_format'] === ledgerExportFormat;
      const suppliedId = cells['id'];
      // Recognize persisted importer namespaces only. Derived transfer and lot IDs are reserved.
      const originalId =
        exported &&
        suppliedId &&
        /^(canonical|coinbase|kraken|jpstd|bitflyer|demo):/.test(suppliedId);
      const id = originalId
        ? suppliedId
        : suppliedId
          ? `canonical:${ctx.accountId}:${suppliedId}`
          : ids.next(cells);
      // Reserve the same occurrence ID for subsequent identical rows as on older imports.
      if (hasExtraValues && purpose === 'import') {
        warnings.push(extraValuesWarning(line));
        continue;
      }
      // Historical fee lookup must replay the marker handling used by earlier imports.
      if (purpose === 'import') {
        // Earlier imports discarded amount suffixes. Keep that behavior only when
        // looking up fees that were already generated from an archived withdrawal.
        const conflicts = amountUnits.filter(([column, unit]) => {
          const code = amountCode(cells[column]);
          const declared = cells[unit];
          if (!code || !declared) return false; // Missing pairs are checked below.
          if (unit.endsWith('_currency')) return code !== normalizeValueCurrency(declared);
          const asset = exported ? declared : normalizeTicker(declared);
          const fiat = fiatCurrency(asset);
          return fiat ? code !== fiat : normalizeTicker(code) !== asset;
        });
        if (conflicts.length) {
          if (ctx.trackUnitConflicts) unitConflicts.push({ line, pairs: conflicts });
          const columns = conflicts.map(([column, unit]) => `${column} / ${unit}`).join(', ');
          warnings.push({
            line,
            code: 'invalid_number',
            message: `Conflicting units in ${columns}. Check each pair before importing.`,
            messageJa: `${columns} の単位が一致しません。取り込む前にそれぞれの列を確認してください。`,
          });
          continue;
        }
        if (raw['ledger_format'] && raw['ledger_format'] !== ledgerExportFormat) {
          warn(
            'unrecognized_row',
            `Unsupported ledger_format. Use ${ledgerExportFormat} for a ledger export.`,
          );
          continue;
        }
        if (raw['text_encoding'] && raw['text_encoding'] !== ledgerTextEncoding) {
          warn(
            'unrecognized_row',
            `Unsupported text_encoding. Use ${ledgerTextEncoding} for spreadsheet-escaped text.`,
          );
          continue;
        }
        if (exported) {
          const missing = ['id', 'account'].filter((column) => !cells[column]?.trim());
          if (missing.length) {
            warn(
              'unrecognized_row',
              `Ledger restore needs the original ${missing.join(' and ')}. Check the downloaded CSV.`,
            );
            continue;
          }
        }
      }
      const accountId = cells['account'] || ctx.accountId;
      // Quantities are positive; the column gives the direction (docs/spec/canonical-csv.md).
      // A sign is an error, not something to flip. A zero fee means no fee.
      const amount = (
        assetCol: string,
        qtyCol: string,
        zeroIsNone = false,
      ): AssetAmount | null | undefined => {
        const asset = cells[assetCol];
        const qtyRaw = cells[qtyCol];
        if (!asset && !qtyRaw) return undefined;
        const q = parseAmount(qtyRaw);
        if (q && zeroIsNone && q.isZero()) return undefined;
        if (!asset || !q || !q.greaterThan(0)) {
          warn(
            'invalid_number',
            `Column ${assetCol}/${qtyCol} must hold an asset and a positive number.`,
          );
          return null;
        }
        return { asset: exported ? asset : normalizeTicker(asset), quantity: q.toFixed() };
      };
      const withValue = (a: AssetAmount): AssetAmount => {
        const v = parseAmount(cells['value']);
        const cur = cells['value_currency'];
        return v && cur
          ? { ...a, value: { amount: v.toFixed(), currency: normalizeValueCurrency(cur) } }
          : a;
      };
      const sent = amount('sent_asset', 'sent_quantity');
      const received = amount('received_asset', 'received_quantity');
      const fee = amount('fee_asset', 'fee_quantity', true);
      if (sent === null || received === null || fee === null) continue;
      // Optional columns: a value that is present but unreadable is an error, never ignored
      // (e.g. a malformed acquired_at would silently turn a long-term holding short-term).
      const filled = (col: string): boolean => (cells[col] ?? '') !== '';
      // Older imports accepted a currency without an amount. Replay that rule only
      // when identifying a fee that the original withdrawal already generated.
      const needsAmount = (column: string): boolean =>
        filled(column) || (purpose === 'import' && filled(column + '_currency'));
      if (needsAmount('value')) {
        // A market value can't be negative: it would invert basis and income.
        const v = parseAmount(cells['value']);
        if (!v || v.lessThan(0) || !filled('value_currency')) {
          warn(
            'invalid_number',
            'Enter a non-negative value and its value_currency together, or leave both blank.',
          );
          continue;
        }
      }
      if (needsAmount('cost_basis')) {
        // Same invariants as the set_cost_basis override: a number, non-negative, with currency.
        const basis = parseAmount(cells['cost_basis']);
        if (!basis || basis.lessThan(0) || !filled('cost_basis_currency')) {
          warn(
            'invalid_number',
            'Enter a non-negative cost_basis and its cost_basis_currency together, or leave both blank.',
          );
          continue;
        }
      }
      if (filled('acquired_at')) {
        const acquired = parseTimestamp(cells['acquired_at'], 'Z');
        if (!acquired) {
          warn('invalid_timestamp', `Unreadable acquired_at "${cells['acquired_at'] ?? ''}".`);
          continue;
        }
        // A lot can't be acquired after it arrives; it would skew holding periods.
        if (parseInstant(acquired) > parseInstant(timestamp)) {
          warn('invalid_timestamp', 'acquired_at must not be later than the row timestamp.');
          continue;
        }
      }
      const kind = (cells['type'] ?? '').toLowerCase();
      if (fee && (kind === 'deposit' || kind === 'income')) {
        warn(
          'unrecognized_row',
          `Move the fee on this ${kind} to a separate fee row with its own ID. If the incoming transaction is already correct in your ledger, upload only the missing fee.`,
        );
        continue;
      }
      // v1 export extensions retain independent valuations of the sent and fee legs.
      let invalidLeg = false;
      for (const [column, leg] of [
        ['sent_value', sent],
        ['fee_value', fee],
      ] as const) {
        const currency = cells[column + '_currency'];
        if (!filled(column) && !currency) continue;
        const value = parseAmount(cells[column]);
        const supported =
          kind === 'trade' ||
          (column === 'fee_value' && (kind === 'transfer' || kind === 'withdrawal'));
        if (!supported || !leg || !currency || !value || value.lessThan(0)) {
          warn('invalid_number', `${column} needs a leg, non-negative amount and currency.`);
          invalidLeg = true;
          break;
        }
        leg.value = { amount: value.toFixed(), currency: normalizeValueCurrency(currency) };
      }
      if (invalidLeg) continue;
      if (purpose === 'import') {
        const unused = unusedColumnsByType.get(kind)?.filter(filled);
        if (unused?.length) {
          warn(
            'unrecognized_row',
            `This ${kind} row cannot record ${unused.join(', ')}. Check the transaction type and the populated columns.`,
          );
          continue;
        }
      }
      const feePart = fee ? { fee } : {};
      const sourceRef = `line ${line}`;

      switch (kind) {
        case 'trade':
          if (!sent || !received) {
            warn('unrecognized_row', 'A trade needs both sent_* and received_* columns.');
            continue;
          }
          events.push({
            kind: 'trade',
            id,
            timestamp,
            accountId,
            sent,
            received: withValue(received),
            ...feePart,
            sourceRef,
          });
          break;
        case 'transfer': {
          const to = cells['to_account'];
          if (!sent || !to) {
            warn('unrecognized_row', 'A transfer needs sent_* and to_account.');
            continue;
          }
          events.push({
            kind: 'transfer',
            id,
            timestamp,
            fromAccountId: accountId,
            toAccountId: to,
            asset: sent.asset,
            quantity: sent.quantity,
            ...feePart,
            sourceRef,
          });
          break;
        }
        case 'income': {
          const incomeType = (cells['income_type'] || 'other').toLowerCase() as IncomeType;
          if (!received || !INCOME_TYPES.includes(incomeType)) {
            warn(
              'unrecognized_row',
              `Income needs received_* and income_type in ${INCOME_TYPES.join(', ')}.`,
            );
            continue;
          }
          events.push({
            kind: 'income',
            id,
            timestamp,
            accountId,
            incomeType,
            received: withValue(received),
            sourceRef,
          });
          break;
        }
        case 'fee':
          if (!fee) {
            warn('unrecognized_row', 'A fee row needs fee_asset and fee_quantity.');
            continue;
          }
          events.push({ kind: 'fee', id, timestamp, accountId, fee: withValue(fee), sourceRef });
          break;
        case 'deposit': {
          if (!received) {
            warn('unrecognized_row', 'A deposit needs received_*.');
            continue;
          }
          const basis = parseAmount(cells['cost_basis']);
          const basisCurrency = cells['cost_basis_currency'];
          const acquiredAt = parseTimestamp(cells['acquired_at'], 'Z');
          events.push({
            kind: 'external_deposit',
            id,
            timestamp,
            accountId,
            received: withValue(received),
            ...(basis && basisCurrency
              ? {
                  costBasis: {
                    amount: basis.toFixed(),
                    currency: normalizeValueCurrency(basisCurrency),
                  },
                }
              : {}),
            ...(acquiredAt ? { acquiredAt } : {}),
            sourceRef,
          });
          break;
        }
        case 'withdrawal':
          if (!sent) {
            warn('unrecognized_row', 'A withdrawal needs sent_*.');
            continue;
          }
          if (fee) pairedWithdrawals.add(events.length);
          events.push({
            kind: 'external_withdrawal',
            id,
            timestamp,
            accountId,
            sent: withValue(sent),
            sourceRef,
          });
          if (fee)
            events.push({ kind: 'fee', id: `${id}:fee`, timestamp, accountId, fee, sourceRef });
          break;
        case 'ignore':
          skipped++;
          continue;
        default:
          warn('unknown_type', `Unknown type "${cells['type'] ?? ''}".`);
          continue;
      }
      if (!suppliedId && firstByContent) {
        // The columns are fixed for this table. Compare decoded cell values directly,
        // before the occurrence suffix would distinguish two identical records.
        const key = JSON.stringify(cells);
        const firstLine = firstByContent.get(key);
        if (firstLine === undefined) firstByContent.set(key, line);
        generatedIdRows.push(firstLine === undefined ? { line } : { line, firstLine });
      }
      if (!exported && suppliedId) {
        canonicalSourceRows.push({
          id,
          line,
          generatesFeeEvent: kind === 'withdrawal' && Boolean(fee),
        });
      }
    }
    return {
      events,
      ...(pairedWithdrawals.size ? { pairedWithdrawals } : {}),
      ...(unitConflicts.length ? { unitConflicts } : {}),
      ...(generatedIdRows.length ? { generatedIdRows } : {}),
      ...(canonicalSourceRows.length ? { canonicalSourceRows } : {}),
      warnings,
      stats: {
        rows: table.rows.length,
        imported: table.rows.length - skipped - countLines(warnings),
        skipped,
      },
    };
  },
} satisfies CsvImporter;

/** Number of distinct lines that produced a warning (each such row was not imported). */
export function countLines(warnings: readonly ImportWarning[]): number {
  return new Set(
    warnings.filter((w) => w.line !== null && w.code !== 'assumption').map((w) => w.line),
  ).size;
}
