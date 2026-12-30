import { dec, fiatAsset, type TradeEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import { extraValuesWarning } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp } from '../values';

const brokerage = [
  '処理時間',
  '通貨ペア',
  '方向',
  '約定量',
  '約定価格',
  '基軸通貨',
  '約定総額',
  '決済通貨',
  '注文ID',
];
const exchange = [
  '処理時間',
  '注文ステータス',
  '通貨ペア',
  '方向',
  '約定量',
  '約定価格',
  '決済通貨',
  '約定総額',
  '基軸通貨',
  '手数料',
  '通貨単位',
  '注文ID',
];

function amount(raw: string | undefined) {
  if (!raw || raw.length > 96 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const value = dec(raw.replaceAll(',', ''));
  return value.sd() <= 60 ? value : null;
}

function bitTrade(kind: 'brokerage' | 'exchange'): CsvImporter {
  const broker = kind === 'brokerage';
  return {
    id: `bittrade.${kind}.csv.v1`,
    name: broker ? 'BitTrade 販売所の約定明細書 (CSV)' : 'BitTrade 取引所の約定明細書 (CSV)',
    markets: ['jp'],
    requiredColumns: broker ? brokerage : exchange,
    exactColumns: true,
    format: {
      status: 'unverified',
      sources: [
        'https://support.bittrade.co.jp/hc/ja/articles/360025740933',
        'https://support.cryptolinc.com/hc/ja/articles/8403347379599',
        'https://cryptolinc.com/blog/bittrade-pl-calculation',
      ],
      notes:
        'Public heading lists and synthetic rows. JPY spot only. Check the time zone, units, gross amounts and order IDs against the original export.',
    },
    parse(table, { accountId }) {
      const events: TradeEvent[] = [];
      const warnings: ImportWarning[] = [];
      const priorEventIdsByLine = new Map<number, readonly string[]>();
      // The published columns have an order ID but no separate fill ID. Never
      // collapse a possible pair of identical fills into a single transaction.
      const seen = new Set<string>();
      const repeated = new Set<string>();
      for (const { cells } of table.rows) {
        const order = cells['注文ID'];
        if (!order) continue;
        if (seen.has(order)) repeated.add(order);
        seen.add(order);
      }
      for (const { line, cells, hasExtraValues } of table.rows) {
        const warn = (code: ImportWarning['code'], message: string, messageJa: string) =>
          warnings.push({ line, code, message, messageJa });
        const order = cells['注文ID'];
        if (!order || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(order)) {
          warn(
            'unrecognized_row',
            'Check the order ID. Use the original text without spreadsheet formatting.',
            '注文IDを確認してください。表計算ソフトで変換されていない元の値が必要です。',
          );
          continue;
        }
        const id = `bittrade:${kind}:${encodeURIComponent(accountId)}:${order}`;
        priorEventIdsByLine.set(line, [id]);
        if (hasExtraValues) {
          warn(
            'unrecognized_row',
            extraValuesWarning(line).message,
            extraValuesWarning(line, 'ja').message,
          );
          continue;
        }
        if (repeated.has(order)) {
          warn(
            'unrecognized_row',
            'Multiple rows share this order ID. Check for separate fills or duplicate rows.',
            '注文IDが重複しています。分割約定または重複行がないか確認してください。',
          );
          continue;
        }
        const side = cells['方向']?.toLowerCase();
        const buy = side === '買い' || side === '買' || side === 'buy';
        if (!buy && side !== '売り' && side !== '売' && side !== 'sell') {
          warn(
            'unsupported_type',
            'Expected a buy or sell in 方向.',
            '「方向」欄の買い・売りを確認してください。',
          );
          continue;
        }
        if (
          !broker &&
          !['成行', '指値', '成行注文', '指値注文', '約定済み', '全約定'].includes(
            cells['注文ステータス'] ?? '',
          )
        ) {
          warn(
            'unsupported_type',
            'Check the order type and confirm the entire order executed.',
            '注文種別と全数量の約定を確認してください。',
          );
          continue;
        }
        const base = cells['基軸通貨']?.toUpperCase() ?? '';
        const pair = cells['通貨ペア']?.toUpperCase() ?? '';
        if (
          !/^[A-Z0-9]{1,20}$/.test(base) ||
          isFiatTicker(base) ||
          cells['決済通貨']?.toUpperCase() !== 'JPY' ||
          !['/', '-', '_', ''].some((separator) => pair === base + separator + 'JPY')
        ) {
          warn(
            'unrecognized_row',
            'Expected a crypto/JPY pair matching the base and settlement currencies.',
            '通貨ペア、基軸通貨の銘柄、決済通貨のJPYが一致するか確認してください。',
          );
          continue;
        }
        const timestamp = parseTimestamp(cells['処理時間'], '+09:00');
        if (!timestamp) {
          warn(
            'invalid_timestamp',
            'Check the execution date and time.',
            '処理時間の年月日と時刻を確認してください。',
          );
          continue;
        }
        const quantity = amount(cells['約定量']);
        const price = amount(cells['約定価格']);
        const total = amount(cells['約定総額']);
        if (
          !quantity ||
          quantity.isZero() ||
          !price ||
          price.isZero() ||
          !total ||
          total.isZero() ||
          quantity.sd() + price.sd() > 60 ||
          !quantity.times(price).eq(total)
        ) {
          warn(
            'invalid_number',
            'Expected positive amounts and an exact yen total equal to quantity times price. Check rounding before importing.',
            '約定量・約定価格・約定総額は正の数が必要です。約定量と価格の積が総額と一致するか、端数処理も確認してください。',
          );
          continue;
        }
        const coin = { asset: normalizeTicker(base), quantity: quantity.toFixed() };
        const yen = { asset: fiatAsset('JPY'), quantity: total.toFixed() };
        let fee: TradeEvent['fee'];
        if (!broker) {
          const charge = amount(cells['手数料']);
          const unit = cells['通貨単位']?.toUpperCase();
          if (!charge) {
            warn(
              'invalid_number',
              'Expected an explicit zero or positive fee. Check blanks and rebates separately.',
              '手数料は0以上の数値が必要です。空欄やリベートは個別に確認してください。',
            );
            continue;
          }
          if (unit !== base && unit !== 'JPY' && (unit || !charge.isZero())) {
            warn(
              'unrecognized_row',
              'Check the fee currency against the traded pair.',
              '手数料の通貨単位と通貨ペアを確認してください。',
            );
            continue;
          }
          if (!charge.isZero()) {
            if (charge.gte(unit === base ? quantity : total)) {
              warn(
                'invalid_number',
                'The fee reaches or exceeds the corresponding trade amount.',
                '手数料が対応する取引額以上です。',
              );
              continue;
            }
            fee = { asset: unit === base ? coin.asset : yen.asset, quantity: charge.toFixed() };
          }
        }
        priorEventIdsByLine.delete(line);
        events.push({
          kind: 'trade',
          id,
          accountId,
          timestamp,
          sourceRef: `line ${line}`,
          sent: buy ? yen : coin,
          received: buy ? coin : yen,
          ...(fee ? { fee } : {}),
        });
        warn(
          'assumption',
          broker
            ? 'Check that the reported yen total is the settlement with no separate brokerage fee. Times without an offset use Japan time.'
            : 'Check that this order represents one execution with fees separate from the gross amounts. Times without an offset use Japan time.',
          broker
            ? '約定総額が円の受渡金額で、別途手数料がないか確認してください。時差表記のない日時は日本時間として扱います。'
            : '注文ごとに約定が1件で、手数料が約定量・総額とは別か確認してください。時差表記のない日時は日本時間として扱います。',
        );
      }
      return {
        events,
        warnings,
        priorEventIdsByLine,
        stats: { rows: table.rows.length, imported: events.length, skipped: 0 },
      };
    },
  };
}
export const bitTradeBrokerageCsv = bitTrade('brokerage');
export const bitTradeExchangeCsv = bitTrade('exchange');
