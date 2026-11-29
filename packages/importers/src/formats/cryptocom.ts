import type { AssetAmount, LedgerEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import type { CsvImporter, ImportWarning } from '../types';
import { parseAmount, parseTimestamp, RowIds } from '../values';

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

export const cryptoComCsv: CsvImporter = {
  id: 'cryptocom.token-wallet.csv.v1',
  name: 'Crypto.com App Token Wallet (CSV)',
  markets: ['us'],
  format: {
    status: 'unverified',
    sources: [
      'https://help.crypto.com/en/articles/3438579-how-do-i-export-my-transaction-history-app',
      'https://github.com/rotki/rotki/blob/b5b3f6a47430ca17af8a6ed47c950d4215a64b44/rotkehlchen/tests/data/cryptocom_trades_list.csv',
      'https://github.com/rotki/rotki/blob/b5b3f6a47430ca17af8a6ed47c950d4215a64b44/rotkehlchen/tests/data/cryptocom_special_events.csv',
    ],
    notes: 'Token Wallet only. Checked against public fixtures and synthetic cases.',
  },
  requiredColumns: columns,
  parse(table, { accountId }) {
    const ids = new RowIds(`cryptocom:${accountId}`);
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    let skipped = 0;
    for (const { cells, line } of table.rows) {
      const kind = cells['Transaction Kind'] ?? '';
      const warn = (code: ImportWarning['code'], message: string) =>
        warnings.push({ line, code, message });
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
      const amount = parseAmount(cells['Amount']);
      if (!currency || !amount?.isFinite() || amount.isZero()) {
        warn('invalid_number', 'Expected Currency and a finite, nonzero Amount.');
        continue;
      }
      const nativeCurrency = (cells['Native Currency'] ?? '').toUpperCase();
      const nativeAmount = parseAmount(cells['Native Amount']);
      const value =
        isFiatTicker(nativeCurrency) &&
        nativeCurrency.length === 3 &&
        nativeAmount?.isFinite() &&
        !nativeAmount.isZero()
          ? { currency: nativeCurrency, amount: nativeAmount.abs().toFixed() }
          : undefined;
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
        const usd = parseAmount(cells['Native Amount (in USD)']);
        if (usd?.isFinite() && !usd.isZero()) {
          warn(
            'assumption',
            'Native valuation is unavailable. Used the USD valuation reported in the same row.',
          );
          return { ...side, value: { currency: 'USD', amount: usd.abs().toFixed() } };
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
        const toAmount = parseAmount(cells['To Amount']);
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
    return {
      events,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
