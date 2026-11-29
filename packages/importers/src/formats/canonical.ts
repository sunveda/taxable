import {
  incomeTypes,
  parseInstant,
  type AssetAmount,
  type IncomeType,
  type LedgerEvent,
} from '@svdt/domain';
import { normalizeTicker } from '../assets';
import { contractAssetId } from '../contract-asset';
import type { CsvTable } from '../csv';
import type { CsvImporter, ImportContext, ImportResult, ImportWarning } from '../types';
import { parseAmount, parseTimestamp, RowIds } from '../values';

/**
 * svdt canonical CSV: our own documented format (docs/spec/canonical-csv.md). Users and
 * partners can convert any export into it, so it's the fallback for every exchange.
 */
export const canonicalCsv: CsvImporter = {
  id: 'svdt.canonical.v1',
  name: 'svdt canonical CSV (v1)',
  markets: ['us', 'jp'],
  format: { status: 'verified', sources: ['docs/spec/canonical-csv.md'] },
  requiredColumns: ['timestamp', 'type'],
  parse(table: CsvTable, ctx: ImportContext): ImportResult {
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const ids = new RowIds(`canonical:${ctx.accountId}`);
    const qualifiedColumns = ['sent_asset', 'received_asset', 'fee_asset'].filter((column) =>
      table.header.includes(column + '_id'),
    );
    let skipped = 0;

    for (const { line, cells: source } of table.rows) {
      const warn = (code: ImportWarning['code'], message: string): void => {
        warnings.push({ line, code, message });
      };
      const timestamp = parseTimestamp(source['timestamp'], 'Z');
      if (!timestamp) {
        warn('invalid_timestamp', `Unreadable timestamp "${source['timestamp'] ?? ''}".`);
        continue;
      }
      const cells = qualifiedColumns.length ? { ...source } : source;
      let invalidAsset = false;
      for (const column of qualifiedColumns) {
        const idColumn = column + '_id';
        const rawId = source[idColumn];
        if (!rawId) {
          // Extending a ticker-only template with empty ID columns must preserve its row IDs.
          delete cells[idColumn];
          continue;
        }
        const token = contractAssetId(rawId);
        if (!token) {
          warnings.push({
            line,
            code: 'unrecognized_row',
            message: `Invalid token identifier in ${idColumn}. Use an EVM ERC-20 contract ID or a Solana token mint ID.`,
            messageJa: `${idColumn} のトークン識別子が無効です。EVM の ERC-20 コントラクト ID または Solana のトークンミント ID を指定してください。`,
          });
          invalidAsset = true;
          continue;
        }
        // Hash the canonical token identity independently of its optional display symbol.
        cells[idColumn] = token;
        delete cells[column];
      }
      if (invalidAsset) continue;
      const id = cells['id'] ? `canonical:${ctx.accountId}:${cells['id']}` : ids.next(cells);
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
        const assetId = cells[assetCol + '_id'] ?? (asset ? normalizeTicker(asset) : undefined);
        if (!assetId && !qtyRaw) return undefined;
        const q = parseAmount(qtyRaw);
        if (q && zeroIsNone && q.isZero()) return undefined;
        if (!assetId || !q || !q.greaterThan(0)) {
          warn(
            'invalid_number',
            `Column ${assetCol}/${qtyCol} must hold an asset and a positive number.`,
          );
          return null;
        }
        return { asset: assetId, quantity: q.toFixed() };
      };
      const withValue = (a: AssetAmount): AssetAmount => {
        const v = parseAmount(cells['value']);
        const cur = cells['value_currency'];
        return v && cur ? { ...a, value: { amount: v.toFixed(), currency: cur.toUpperCase() } } : a;
      };
      const sent = amount('sent_asset', 'sent_quantity');
      const received = amount('received_asset', 'received_quantity');
      const fee = amount('fee_asset', 'fee_quantity', true);
      if (sent === null || received === null || fee === null) continue;
      // Optional columns: a value that is present but unreadable is an error, never ignored
      // (e.g. a malformed acquired_at would silently turn a long-term holding short-term).
      const filled = (col: string): boolean => (cells[col] ?? '') !== '';
      if (filled('value')) {
        // A market value can't be negative: it would invert basis and income.
        const v = parseAmount(cells['value']);
        if (!v || v.isNegative() || !filled('value_currency')) {
          warn('invalid_number', 'value must be a non-negative number and needs value_currency.');
          continue;
        }
      }
      if (filled('cost_basis')) {
        // Same invariants as the set_cost_basis override: a number, non-negative, with currency.
        const basis = parseAmount(cells['cost_basis']);
        if (!basis || basis.isNegative() || !filled('cost_basis_currency')) {
          warn(
            'invalid_number',
            'cost_basis must be a non-negative number and needs cost_basis_currency.',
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
      const feePart = fee ? { fee } : {};
      const sourceRef = `line ${line}`;

      switch ((cells['type'] ?? '').toLowerCase()) {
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
          if (!received || !incomeTypes.includes(incomeType)) {
            warn(
              'unrecognized_row',
              `Income needs received_* and income_type in ${incomeTypes.join(', ')}.`,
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
              ? { costBasis: { amount: basis.toFixed(), currency: basisCurrency.toUpperCase() } }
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
          break;
        default:
          warn('unknown_type', `Unknown type "${cells['type'] ?? ''}".`);
      }
    }
    return {
      events,
      warnings,
      stats: {
        rows: table.rows.length,
        imported: table.rows.length - skipped - countLines(warnings),
        skipped,
      },
    };
  },
};

/** Number of distinct lines that produced a warning (each such row was not imported). */
export function countLines(warnings: readonly ImportWarning[]): number {
  return new Set(
    warnings.filter((w) => w.line !== null && w.code !== 'assumption').map((w) => w.line),
  ).size;
}
