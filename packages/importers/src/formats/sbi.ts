import { dec, fiatAsset, type TradeEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import { extraValuesWarning } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp } from '../values';

function decimal(raw: string | undefined) {
  if (!raw || raw.length > 96 || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  const value = dec(raw.replaceAll(',', ''));
  return value.sd() <= 60 ? value : null;
}

function emptyOrZero(raw: string | undefined) {
  return !raw || raw === '-' || decimal(raw)?.isZero() === true;
}

// Unlabelled nonzero trading fees could be in another currency or be rebates.
// Neither their denomination nor their sign can be inferred from a yen quote.
function tradingFee(raw: string | undefined) {
  if (!raw) return null;
  const match = /^(?:JPY\s*|[¥￥])(.+)$|^(.+?)\s*(?:JPY|円)$/i.exec(raw);
  const fee = decimal(match ? (match[1] ?? match[2]) : raw);
  return match || fee?.isZero() ? fee : null;
}

const columns = [
  '約定日時',
  '取引番号',
  '取引区分',
  '銘柄',
  '注文先（自己または委託の別）',
  '売買',
  '数量',
  '約定レート',
  '建玉損益',
  '建玉損益（円）',
  '取引手数料',
  'レバレッジ手数料',
  '決済損益（円）',
  '円転レート',
];
// The heading changed, but the execution identity and receipt history did not.
export const sbiTradeReport: CsvImporter = {
  id: 'sbi-vc.trade-record.csv.v1',
  name: 'SBI VC Trade 約定履歴 (CSV)',
  markets: ['jp'],
  requiredColumns: columns,
  alternateColumns: columns.map((name) =>
    name === 'レバレッジ手数料' ? 'ファンディングレート（円）' : name,
  ),
  exactColumns: true,
  format: {
    status: 'unverified',
    sources: [
      'https://www.sbivc.co.jp/faqs/content/apvc2fpgs6',
      'https://support.cryptolinc.com/hc/ja/articles/8029872430479',
      'https://grid.cryptact.com/exchanges/sbivc',
      'https://support.cryptact.com/hc/ja/articles/24392589557145',
    ],
    notes:
      'Synthetic JPY spot examples. Only the execution report is parsed. Verify time, gross yen, labels, fees and transaction identifiers before relying on a result.',
  },
  parse(table, { accountId }) {
    const events: TradeEvent[] = [];
    const warnings: ImportWarning[] = [];
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    const counts = new Map<string, number>();
    for (const { cells } of table.rows) {
      const number = cells['取引番号'];
      if (number) counts.set(number, (counts.get(number) ?? 0) + 1);
    }
    for (const { cells, line, hasExtraValues } of table.rows) {
      const warn = (code: ImportWarning['code'], message: string, messageJa: string) =>
        warnings.push({ line, code, message, messageJa });
      const number = cells['取引番号'];
      if (!number || !/^[0-9]{1,64}$/.test(number)) {
        warn(
          'unrecognized_row',
          'Check the original transaction number. Keep every digit.',
          '取引番号は元の数字を省略せずに入力してください。',
        );
        continue;
      }
      // Numbering follows the execution even if an overlapping download uses
      // another heading for the margin cost column.
      const id = `sbi-vc:spot:${encodeURIComponent(accountId)}:${number}`;
      priorEventIdsByLine.set(line, [id]);
      if (hasExtraValues) {
        warn(
          'unrecognized_row',
          extraValuesWarning(line).message,
          extraValuesWarning(line, 'ja').message,
        );
        continue;
      }
      if (counts.get(number) !== 1) {
        warn(
          'unrecognized_row',
          'This transaction number occurs more than once. Check all matching rows.',
          '取引番号が重複しています。同じ番号の行をすべて確認してください。',
        );
        continue;
      }
      const type = cells['取引区分'];
      if (type !== '現物' && type !== '現物取引') {
        warn(
          'unsupported_type',
          'Only explicitly identified spot trades are accepted. Review leveraged transactions separately.',
          '現物取引のみが対象です。レバレッジ取引などは別途確認してください。',
        );
        continue;
      }
      const fx = cells['円転レート'];
      if (
        ![
          '建玉損益',
          '建玉損益（円）',
          'レバレッジ手数料',
          'ファンディングレート（円）',
          '決済損益（円）',
        ].every((key) => emptyOrZero(cells[key])) ||
        (!emptyOrZero(fx) && !decimal(fx)?.eq(1))
      ) {
        warn(
          'unrecognized_row',
          'Check position amounts, funding or leverage costs, settlement results and conversion rate.',
          '建玉損益、ファンディングレートまたはレバレッジ手数料、決済損益、円転レートを確認してください。',
        );
        continue;
      }
      const symbol = cells['銘柄']?.toUpperCase() ?? '';
      const pair = /^([A-Z0-9]{1,20})[/_-]JPY$/.exec(symbol);
      if (!pair || !/[A-Z]/.test(pair[1]!) || isFiatTicker(pair[1]!)) {
        warn(
          'unrecognized_row',
          'Expected an explicit crypto/JPY pair in 銘柄. Check both units.',
          '銘柄に暗号資産とJPYの両方が必要です。通貨ペアを確認してください。',
        );
        continue;
      }
      const side = cells['売買'];
      const buy = side === '買' || side === '買い';
      if (!buy && side !== '売' && side !== '売り') {
        warn('unsupported_type', 'Check the buy or sell label.', '売買区分を確認してください。');
        continue;
      }
      const timestamp = parseTimestamp(cells['約定日時'], '+09:00');
      if (!timestamp) {
        warn(
          'invalid_timestamp',
          'Check the execution date and time.',
          '約定日時を確認してください。',
        );
        continue;
      }
      const quantity = decimal(cells['数量']);
      const rate = decimal(cells['約定レート']);
      if (
        !quantity ||
        quantity.isZero() ||
        !rate ||
        rate.isZero() ||
        quantity.sd() + rate.sd() > 60
      ) {
        warn(
          'invalid_number',
          'Expected a positive quantity and rate with a precise yen product.',
          '数量と約定レートには正の数が必要です。金額の桁数も確認してください。',
        );
        continue;
      }
      const gross = quantity.times(rate);
      const fee = tradingFee(cells['取引手数料']);
      if (!fee || fee.gte(gross)) {
        warn(
          'invalid_number',
          'Expected a zero trading fee or a positive fee explicitly in yen below the gross amount. Check missing units and rebates separately.',
          '取引手数料は0、または円表記のある約定金額未満の正の金額が必要です。単位のない金額やリベートは別途確認してください。',
        );
        continue;
      }
      const coin = { asset: normalizeTicker(pair[1]!), quantity: quantity.toFixed() };
      const yen = { asset: fiatAsset('JPY'), quantity: gross.toFixed() };
      priorEventIdsByLine.delete(line);
      events.push({
        id,
        accountId,
        kind: 'trade',
        timestamp,
        sourceRef: `line ${line}`,
        sent: buy ? yen : coin,
        received: buy ? coin : yen,
        ...(!fee.isZero() ? { fee: { asset: yen.asset, quantity: fee.toFixed() } } : {}),
      });
      warn(
        'assumption',
        'Check quantity times rate against the actual yen settlement. Fees are separate. Times without offsets use Japan time. Avoid duplicate trades from CASHFLOW.',
        '数量と約定レートの積が手数料を除く約定金額と一致するか確認してください。時差表記がない場合は日本時間です。CASHFLOWとの重複にご注意ください。',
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
