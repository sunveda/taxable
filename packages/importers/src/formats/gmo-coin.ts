import { dec, type Decimal, type LedgerEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp, RowIds } from '../values';

// The statement shows plain decimal quantities and may group thousands.
function amount(raw: string | undefined): Decimal | null {
  const value = (raw ?? '').normalize('NFKC');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return null;
  return dec(value.replaceAll(',', ''));
}

export const gmoCoinCsv: CsvImporter = {
  id: 'gmo-coin.statement.csv.v1',
  name: 'GMOコイン 明細CSV (JPY spot trades)',
  markets: ['jp'],
  format: {
    status: 'unverified',
    sources: [
      'Statement export: https://support.coin.z.com/hc/ja/articles/115007387148',
      'Dealer settlement label: https://coin.z.com/jp/news/2023/07/11382/',
      'CryptoLinC statement header: https://support.cryptolinc.com/hc/ja/articles/8029634865551',
      'CryptoLinC worked statement with maker rebates: https://cryptolinc.com/blog/gmo-coin-pl-calculation',
    ],
    notes:
      'JPY spot purchases and sales. Checked against a published worked example. An anonymized original CSV is still needed.',
  },
  requiredColumns: [
    '日時',
    '精算区分',
    '日本円受渡金額',
    '約定ID',
    '建玉ID',
    '銘柄名',
    '取引区分',
    '売買区分',
    '約定数量',
    '約定金額',
    '注文手数料',
    'レバレッジ手数料',
  ],
  parse(table, { accountId }) {
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const rowIds = new RowIds(`gmo:${accountId}:row`);
    let skipped = 0;
    for (const { line, cells } of table.rows) {
      const category = cells['精算区分'];
      const asset = cells['銘柄名'] ?? '';
      if (
        category === '日本円入出金' &&
        asset === 'JPY' &&
        !cells['売買区分'] &&
        !cells['授受区分']
      ) {
        skipped++;
        continue;
      }
      if (category !== '取引所現物取引' && category !== '販売所取引') {
        warnings.push({
          line,
          code: 'unsupported_type',
          message: `未対応の精算区分 (unsupported settlement): ${category}.`,
        });
        continue;
      }
      const side = cells['売買区分'];
      const leverageFee = amount(cells['レバレッジ手数料'] || '0');
      if (
        (side !== '買' && side !== '売') ||
        !/^[A-Z0-9]+$/.test(asset) ||
        isFiatTicker(asset) ||
        cells['建玉ID'] ||
        cells['取引区分'] ||
        !leverageFee?.isZero()
      ) {
        warnings.push({
          line,
          code: 'unrecognized_row',
          message: '現物売買を確認できません (ambiguous asset, side or margin fields).',
        });
        continue;
      }
      const timestamp = parseTimestamp(cells['日時'], '+09:00');
      if (!timestamp) {
        warnings.push({
          line,
          code: 'invalid_timestamp',
          message: '日時を読み取れません (invalid trade time).',
        });
        continue;
      }
      const quantity = amount(cells['約定数量']);
      const gross = amount(cells['約定金額'])?.abs();
      const fee = amount(cells['注文手数料'] || '0');
      const settled = amount(cells['日本円受渡金額']);
      if (!quantity?.gt(0) || !gross?.gt(0) || !fee || !settled) {
        warnings.push({
          line,
          code: 'invalid_number',
          message: '売買数量・金額・手数料が不正です (invalid quantity, amount or fee).',
        });
        continue;
      }
      const buy = side === '買';
      const expected = (buy ? gross.negated() : gross).minus(fee);
      if (!expected.eq(settled) || !(buy ? settled.lt(0) : settled.gt(0))) {
        warnings.push({
          line,
          code: 'unrecognized_row',
          message:
            '日本円受渡金額が約定金額と手数料に一致しません (JPY settlement does not reconcile).',
        });
        continue;
      }
      // A negative order fee is a JPY rebate. The ledger's fee is a cost, so use
      // the net consideration for a rebated fill and retain separate positive fees.
      const yen = { asset: 'fiat:JPY', quantity: (fee.lt(0) ? settled.abs() : gross).toFixed() };
      const crypto = { asset: normalizeTicker(asset), quantity: quantity.toFixed() };
      const fillId = cells['約定ID'];
      const venue = category === '販売所取引' ? 'dealer' : 'exchange';
      events.push({
        kind: 'trade',
        id:
          fillId && /^[0-9]+$/.test(fillId)
            ? `gmo:${accountId}:${venue}:${fillId}`
            : rowIds.next(cells),
        timestamp,
        accountId,
        sent: buy ? yen : crypto,
        received: buy ? crypto : yen,
        ...(fee.gt(0) ? { fee: { asset: 'fiat:JPY', quantity: fee.toFixed() } } : {}),
        sourceRef: `line ${line}`,
      });
    }
    return {
      events,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
