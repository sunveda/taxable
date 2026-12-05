import {
  allocateProportionally,
  dec,
  type AssetAmount,
  type LedgerEvent,
  Decimal,
  sum,
  type TradeEvent,
  type ValueInput,
} from '@svdt/domain';
import { assertUniqueColumns, extraValuesWarning, type CsvRow } from '../csv';
import { isFiatTicker, normalizeTicker } from '../assets';
import type { CsvImporter, ImportWarning } from '../types';
import { parseNumericCell, parseTimestamp, RowIds } from '../values';

const columns = [
  'Timestamp (UTC)',
  'Transaction Description',
  'Currency',
  'Amount',
  'To Currency',
  'To Amount',
  'Native Currency',
  'Native Amount',
  'Transaction Kind',
];

const recognizedColumns = new Set([...columns, 'Native Amount (in USD)', 'Transaction Hash']);

type Operation =
  | 'buy'
  | 'sell'
  | 'swap'
  | 'card-buy'
  | 'deposit'
  | 'withdraw'
  | 'transfer'
  | 'interest'
  | 'other'
  | 'staking'
  | 'internal';

const operations = new Map<string, Operation>([
  ['viban_purchase', 'buy'],
  ['trading.limit_order.cash_account.purchase_commit', 'buy'],
  ['crypto_viban_exchange', 'sell'],
  ['crypto_exchange', 'swap'],
  ['crypto_purchase', 'card-buy'],
  ['crypto_deposit', 'deposit'],
  ['exchange_to_crypto_transfer', 'deposit'],
  ['crypto_withdrawal', 'withdraw'],
  ['crypto_to_exchange_transfer', 'withdraw'],
  ['crypto_transfer', 'transfer'],
  ['crypto_earn_interest_paid', 'interest'],
  ['mco_stake_reward', 'staking'],
  ['referral_bonus', 'other'],
  ['referral_gift', 'other'],
  ['supercharger_reward_to_app_credited', 'other'],
  ['crypto_earn_program_created', 'internal'],
  ['crypto_earn_program_withdrawn', 'internal'],
  ['lockup_lock', 'internal'],
  ['lockup_unlock', 'internal'],
  ['trading.limit_order.cash_account.purchase_lock', 'internal'],
  ['trading.limit_order.cash_account.purchase_unlock', 'internal'],
]);

function walletValue(cells: CsvRow['cells'], usd = false): ValueInput | undefined {
  const currency = usd ? 'USD' : (cells['Native Currency'] ?? '').toUpperCase();
  const amount = parseNumericCell(cells[usd ? 'Native Amount (in USD)' : 'Native Amount']);
  if (currency.length === 3 && isFiatTicker(currency) && amount?.isFinite() && !amount.isZero()) {
    return { currency, amount: amount.abs().toFixed() };
  }
  return undefined;
}

interface DustLeg {
  asset: string;
  quantity: Decimal;
  native: ValueInput | undefined;
  usd: ValueInput | undefined;
}

/** Use one decimal scale for the shares so their exact sum equals the printed credit. */
function splitDustTotal(total: Decimal, weights: Decimal[]): Decimal[] | null {
  if (weights.length === 1) return [total];
  if (total.sd() > Decimal.precision) return null;
  const quantum = dec(`1e${total.e - Decimal.precision + 1}`);
  const shares = allocateProportionally(total, weights)
    .slice(0, -1)
    .map((share) => share.toNearest(quantum, Decimal.ROUND_DOWN));
  shares.push(total.minus(sum(shares)));
  return shares.every((share) => share.isFinite() && share.gt(0)) ? shares : null;
}

function dustTrades(
  rows: CsvRow[],
  timestamp: string,
  accountId: string,
  ids: RowIds,
  warnings: ImportWarning[],
): TradeEvent[] {
  const reject = (reason: string): TradeEvent[] => {
    for (const { line } of rows) warnings.push({ line, code: 'unrecognized_row', message: reason });
    return [];
  };
  const hashes = new Set(rows.map(({ cells }) => cells['Transaction Hash']).filter(Boolean));
  if (hashes.size > 1)
    return reject('Dust conversion rows at this timestamp have conflicting transaction hashes.');
  let credit: DustLeg | undefined;
  let creditLine = 0;
  const debits: DustLeg[] = [];
  for (const { cells, line } of rows) {
    const asset = normalizeTicker(cells['Currency'] ?? '');
    const amount = parseNumericCell(cells['Amount']);
    const incoming = cells['Transaction Kind'] === 'dust_conversion_credited';
    if (
      !asset ||
      isFiatTicker(cells['Currency'] ?? '') ||
      cells['To Currency'] ||
      cells['To Amount'] ||
      !amount?.isFinite() ||
      amount.isZero() ||
      amount.gt(0) !== incoming ||
      (asset === 'CRO') !== incoming
    ) {
      return reject(
        'Dust conversion has an invalid CRO credit or crypto debit. Review all rows at this timestamp.',
      );
    }
    const leg = {
      asset,
      quantity: amount.abs(),
      native: walletValue(cells),
      usd: walletValue(cells, true),
    };
    if (incoming) {
      if (credit)
        return reject(
          'Multiple CRO credits at this timestamp. The conversion groups are ambiguous.',
        );
      credit = leg;
      creditLine = line;
    } else {
      debits.push(leg);
    }
  }
  if (
    !credit ||
    !debits.length ||
    debits.length > 5 ||
    new Set(debits.map((d) => d.asset)).size !== debits.length
  ) {
    return reject(
      'Expected one CRO credit and one to five distinct debit assets for a dust conversion.',
    );
  }
  // The final leg absorbs the division remainder. Choose it independently of CSV row order.
  debits.sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
  let weights = [dec('1')];
  if (debits.length > 1) {
    const usd = debits.map((d) => d.usd ?? (d.native?.currency === 'USD' ? d.native : undefined));
    const quotes = usd.every(Boolean) ? usd : debits.map((d) => d.native);
    if (!quotes.every((q) => q && q.currency === quotes[0]?.currency)) {
      return reject(
        'Cannot divide a shared CRO credit without a nonzero valuation in one currency for each debit.',
      );
    }
    weights = quotes.map((q) => dec(q!.amount));
  }
  const quantities = splitDustTotal(credit.quantity, weights);
  const value = credit.native ?? credit.usd;
  const values = value && splitDustTotal(dec(value.amount), weights);
  if (!quantities || (value && !values)) {
    return reject('Dust conversion split exceeds the available decimal precision.');
  }
  if (debits.length > 1) {
    warnings.push({
      line: creditLine,
      code: 'assumption',
      message:
        'The export reports one CRO credit. Its quantity and stated value were split in proportion to the reported debit valuations.',
    });
  }
  if (!value && !debits.every((d) => d.native || d.usd)) {
    warnings.push({
      line: creditLine,
      code: 'assumption',
      message:
        'Dust conversion quantities are recorded. Check the price because a nonzero fiat valuation is missing.',
    });
  }
  const sourceRef = `lines ${rows.map((r) => r.line).join(',')}`;
  return debits.map((debit, i) => {
    const debitValue = debit.native ?? debit.usd;
    const quantity = debit.quantity.toFixed();
    return {
      kind: 'trade',
      id: ids.next({ kind: 'dust_conversion', timestamp, asset: debit.asset, quantity }),
      timestamp,
      accountId,
      sourceRef,
      sent: { asset: debit.asset, quantity, ...(debitValue && { value: debitValue }) },
      received: {
        asset: 'CRO',
        quantity: quantities[i]!.toFixed(),
        ...(value &&
          values && { value: { currency: value.currency, amount: values[i]!.toFixed() } }),
      },
    };
  });
}

export const cryptoComCsv: CsvImporter = {
  id: 'cryptocom.token-wallet.csv.v1',
  name: 'Crypto.com App Token Wallet (CSV)',
  markets: ['us'],
  format: {
    status: 'unverified',
    sources: [
      'https://help.crypto.com/en/articles/3701820-how-to-convert-crypto-dust-into-cro',
      'https://help.crypto.com/en/articles/3438579-how-do-i-export-my-transaction-history-app',
      'https://github.com/rotki/rotki/blob/b5b3f6a47430ca17af8a6ed47c950d4215a64b44/rotkehlchen/tests/data/cryptocom_trades_list.csv',
      'https://github.com/rotki/rotki/blob/b5b3f6a47430ca17af8a6ed47c950d4215a64b44/rotkehlchen/tests/data/cryptocom_special_events.csv',
    ],
    notes: 'Token Wallet only. Checked against public fixtures and synthetic cases.',
  },
  requiredColumns: columns,
  parse(table, { accountId }) {
    assertUniqueColumns(table, recognizedColumns, 'Crypto.com Token Wallet');
    const ids = new RowIds(`cryptocom:${accountId}`);
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    let skipped = 0;
    const dustByTime = new Map<string, CsvRow[]>();
    const incompleteDustTimes = new Set<string>();
    for (const row of table.rows) {
      const { cells, line } = row;
      const kind = cells['Transaction Kind'] ?? '';
      if (row.hasExtraValues) {
        warnings.push(extraValuesWarning(line));
        // An extra field can shift the dust kind past its heading, hiding a debit from the group.
        if (!operations.has(kind)) {
          const timestamp = parseTimestamp(cells['Timestamp (UTC)'], 'Z');
          if (timestamp) incompleteDustTimes.add(timestamp);
        }
        continue;
      }
      const warn = (code: ImportWarning['code'], message: string) =>
        warnings.push({ line, code, message });
      if (kind === 'dust_conversion_debited' || kind === 'dust_conversion_credited') {
        const timestamp = parseTimestamp(cells['Timestamp (UTC)'], 'Z');
        if (!timestamp) {
          warn('invalid_timestamp', 'Missing or invalid UTC timestamp for dust conversion.');
        } else {
          const group = dustByTime.get(timestamp);
          if (group) group.push(row);
          else dustByTime.set(timestamp, [row]);
        }
        continue;
      }
      const operation = operations.get(kind);
      if (operation === 'internal') {
        skipped++;
        continue;
      }
      if (!operation) {
        warn(
          'unsupported_type',
          `Unsupported Crypto.com Token Wallet kind "${kind}". Review the original row.`,
        );
        continue;
      }
      const timestamp = parseTimestamp(cells['Timestamp (UTC)'], 'Z');
      if (!timestamp) {
        warn('invalid_timestamp', 'Missing or invalid UTC timestamp.');
        continue;
      }
      const currency = cells['Currency'] ?? '';
      const amount = parseNumericCell(cells['Amount']);
      if (!currency || !amount?.isFinite() || amount.isZero()) {
        warn('invalid_number', 'Expected Currency and a finite, nonzero Amount.');
        continue;
      }
      const nativeCurrency = (cells['Native Currency'] ?? '').toUpperCase();
      const nativeAmount = parseNumericCell(cells['Native Amount']);
      const value = walletValue(cells);
      const asset = normalizeTicker(currency);
      const leg = { asset, quantity: amount.abs().toFixed() };
      // The same movement can be re-exported in a different display language or native currency.
      // Allocate an occurrence only after the row qualifies for import.
      const eventBase = (to?: AssetAmount) => ({
        accountId,
        timestamp,
        sourceRef: `line ${line}`,
        id: ids.next({
          timestamp,
          kind,
          asset,
          amount: amount.toFixed(),
          toAsset: to?.asset ?? '',
          toQuantity: to?.quantity ?? '',
        }),
      });
      const valued = (side: AssetAmount): AssetAmount => {
        if (value) return { ...side, value };
        const usd = walletValue(cells, true);
        if (usd) {
          warn(
            'assumption',
            'Native valuation is unavailable. Used the USD valuation reported in the same row.',
          );
          return { ...side, value: usd };
        }
        if (cells['Native Amount'] || nativeCurrency || cells['Native Amount (in USD)']) {
          warn(
            'assumption',
            'Native valuation is missing, zero, or unreadable. Check the price for this event.',
          );
        }
        return side;
      };
      if (operation === 'buy' || operation === 'sell' || operation === 'swap') {
        const toCurrency = cells['To Currency'] ?? '';
        const toAmount = parseNumericCell(cells['To Amount']);
        const sentFiat = isFiatTicker(currency);
        const receivedFiat = isFiatTicker(toCurrency);
        if (
          !toCurrency ||
          !toAmount?.isFinite() ||
          !toAmount.gt(0) ||
          !amount.lt(0) ||
          sentFiat !== (operation === 'buy') ||
          receivedFiat !== (operation === 'sell') ||
          normalizeTicker(toCurrency) === asset
        ) {
          warn('unrecognized_row', `Expected distinct debit and credit legs for "${kind}".`);
          continue;
        }
        const received = { asset: normalizeTicker(toCurrency), quantity: toAmount.toFixed() };
        events.push({
          ...eventBase(received),
          kind: 'trade',
          sent: leg,
          received: operation === 'swap' ? valued(received) : received,
        });
        continue;
      }
      if (cells['To Currency'] || cells['To Amount'] || isFiatTicker(currency)) {
        warn('unrecognized_row', `Expected a single crypto leg for "${kind}".`);
        continue;
      }
      if (operation === 'card-buy') {
        if (!amount.gt(0) || !value || !nativeAmount?.gt(0)) {
          warn(
            'unrecognized_row',
            'Card purchase needs a positive crypto credit and a positive native fiat value.',
          );
          continue;
        }
        events.push({
          ...eventBase(),
          kind: 'trade',
          sent: { asset: `fiat:${value.currency}`, quantity: value.amount },
          received: leg,
        });
        warn(
          'assumption',
          'Card purchase uses the reported native value as its cost. Check the actual card charge and fees.',
        );
      } else if (
        (operation === 'staking' || operation === 'interest' || operation === 'other') &&
        amount.gt(0)
      ) {
        events.push({
          ...eventBase(),
          kind: 'income',
          incomeType: operation,
          received: valued(leg),
        });
      } else if ((operation === 'deposit' || operation === 'transfer') && amount.gt(0)) {
        events.push({ ...eventBase(), kind: 'external_deposit', received: valued(leg) });
      } else if ((operation === 'withdraw' || operation === 'transfer') && amount.lt(0)) {
        events.push({ ...eventBase(), kind: 'external_withdrawal', sent: valued(leg) });
      } else {
        warn('unrecognized_row', `Unexpected amount direction for "${kind}".`);
      }
    }
    let imported = events.length;
    for (const [timestamp, rows] of dustByTime) {
      if (incompleteDustTimes.has(timestamp)) {
        for (const { line } of rows) {
          warnings.push({
            line,
            code: 'unrecognized_row',
            message:
              'Cannot reconstruct the dust conversion. Check the row with extra fields at this timestamp.',
          });
        }
        continue;
      }
      const trades = dustTrades(rows, timestamp, accountId, ids, warnings);
      if (trades.length) {
        events.push(...trades);
        imported += rows.length;
      }
    }
    warnings.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    return {
      events,
      warnings,
      stats: { rows: table.rows.length, imported, skipped },
    };
  },
};
