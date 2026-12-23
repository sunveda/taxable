import { dec, type Decimal, type TradeEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp, RowIds } from '../values';

// The statement shows plain decimal quantities and may group thousands.
function amount(raw: string | undefined): Decimal | null {
  const value = (raw ?? '').normalize('NFKC');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return null;
  return dec(value.replaceAll(',', ''));
}

const requiredColumns = [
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
];
const transferLabels = ['授受区分', '送付先/送付元', 'トランザクションID'];
const transferAmounts = ['数量', '送付手数料'];
const spotMovementLabels = [...transferLabels, '入出金区分'];
const spotMovementAmounts = [...transferAmounts, '入出金金額'];
const recognizedColumns = new Set([
  ...requiredColumns,
  ...spotMovementLabels,
  ...spotMovementAmounts,
]);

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
  requiredColumns,
  parse(table, { accountId }) {
    assertUniqueColumns(table, recognizedColumns, 'GMO Coin');
    const fills = new Map<string, number[]>();
    const accepted = new Map<number, { event: TradeEvent; terms: string }>();
    const warnings: ImportWarning[] = [];
    const rowIds = new RowIds(`gmo:${accountId}:row`);
    let skipped = 0;
    for (const { line, cells, hasExtraValues } of table.rows) {
      const category = cells['精算区分'];
      const spot = category === '取引所現物取引' || category === '販売所取引';
      const fillId = cells['約定ID'] ?? '';
      const venue = category === '販売所取引' ? 'dealer' : 'exchange';
      const id =
        spot && /^[0-9]+$/.test(fillId) ? `gmo:${accountId}:${venue}:${fillId}` : undefined;
      if (id) {
        const lines = fills.get(id);
        if (lines) lines.push(line);
        else fills.set(id, [line]);
      }
      if (hasExtraValues) {
        warnings.push(extraValuesWarning(line, 'ja'));
        continue;
      }
      const asset = cells['銘柄名'] ?? '';
      const cash = category === '日本円入出金' && asset === 'JPY' && !cells['売買区分'];
      if (spot || cash) {
        const labels = spot ? spotMovementLabels : transferLabels;
        const amounts = spot ? spotMovementAmounts : transferAmounts;
        // Only blank and explicit zero amounts can be ignored.
        const movement =
          labels.find((column) => cells[column]) ??
          amounts.find((column) => cells[column] && !amount(cells[column])?.isZero());
        if (movement) {
          warnings.push({
            line,
            code: 'unrecognized_row',
            message: `別の資金移動を確認してください (review separate movement field: ${movement}).`,
          });
          continue;
        }
      }
      if (cash) {
        skipped++;
        continue;
      }
      if (!spot) {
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
      const event: TradeEvent = {
        kind: 'trade',
        id: id ?? rowIds.next(cells),
        timestamp,
        accountId,
        sent: buy ? yen : crypto,
        received: buy ? crypto : yen,
        ...(fee.gt(0) ? { fee: { asset: 'fiat:JPY', quantity: fee.toFixed() } } : {}),
        sourceRef: `line ${line}`,
      };
      // Compare the reported gross and fee separately even when two rebates yield the same net yen.
      const terms = JSON.stringify([
        Date.parse(timestamp),
        crypto.asset,
        buy,
        crypto.quantity,
        gross.toFixed(),
        fee.toFixed(),
      ]);
      accepted.set(line, { event, terms });
    }
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    for (const [id, lines] of fills) {
      // A withheld numeric fill can still have a saved trade from a different statement.
      const firstLine = lines[0]!;
      const first = accepted.get(firstLine);
      if (first && lines.length === 1) continue;
      const agree = first && lines.every((line) => accepted.get(line)?.terms === first.terms);
      for (const line of lines) {
        if (!agree) priorEventIdsByLine.set(line, [id]);
        if (!accepted.has(line)) continue; // A malformed execution already has its own warning.
        if (agree && line === firstLine) continue;
        accepted.delete(line);
        if (agree) {
          warnings.push({
            line,
            code: 'assumption',
            message: `${firstLine}行目と同じ約定です (duplicate execution from line ${firstLine}).`,
          });
          skipped++;
        } else {
          warnings.push({
            line,
            code: 'unrecognized_row',
            message: '同じ約定IDの行で内容が一致しません (conflicting execution rows).',
          });
        }
      }
    }
    const events = Array.from(accepted.values(), ({ event }) => event);
    return {
      events,
      priorEventIdsByLine,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
