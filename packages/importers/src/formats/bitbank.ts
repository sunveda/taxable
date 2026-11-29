import { dec, fiatAsset, isFiat, type LedgerEvent } from '@svdt/domain';
import { normalizeTicker } from '../assets';
import type { CsvRow } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp } from '../values';

const localDateTime = /^\d{4}[/-]\d{1,2}[/-]\d{1,2} \d{1,2}:\d{2}:\d{2}$/;

function positiveDecimal(cell: string | undefined) {
  if (!cell || !/^\d+(?:\.\d+)?$/.test(cell)) return null;
  const value = dec(cell);
  return value.isZero() ? null : value;
}

const columns = ['注文ID', '通貨', '売/買', '数量', '指値価格', '売買日時'] as const;
const aliases = new Map([
  ['BCC', 'BCH'],
  ['MATIC', 'POL'],
  ['RNDR', 'RENDER'],
]);

export const bitbankBrokerageCsv: CsvImporter = {
  id: 'bitbank.brokerage.csv.v1',
  name: 'bitbank 販売所 売買履歴 (CSV)',
  markets: ['jp'],
  requiredColumns: columns,
  format: {
    status: 'unverified',
    sources: [
      'https://support.bitbank.cc/hc/ja/articles/360038712134',
      'https://github.com/bitbankinc/bitbank-lab-cli/tree/288c6bcfa46a6bb1fb737cecfb5d2e2903ae0ac5/cli/tax/import-csv',
      'https://github.com/bitbankinc/bitbank-lab-cli/blob/288c6bcfa46a6bb1fb737cecfb5d2e2903ae0ac5/cli/tax/import/symbol-alias.ts',
      'https://support.bitbank.cc/hc/en-us/articles/360004669734',
    ],
    notes:
      'Synthetic fixtures. The yen leg is calculated from the displayed quantity and unit price.',
  },
  parse(table, { accountId }) {
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const orders = new Map<string, CsvRow[]>();
    let skipped = 0;
    for (const row of table.rows) {
      const id = row.cells['注文ID'];
      if (!id) {
        warnings.push({
          line: row.line,
          code: 'unrecognized_row',
          message: 'Missing bitbank order ID (注文ID).',
          messageJa: '注文IDが空欄です。',
        });
        continue;
      }
      const group = orders.get(id);
      if (group) group.push(row);
      else orders.set(id, [row]);
    }

    for (const [id, rows] of orders) {
      const { line, cells } = rows[0]!;
      if (rows.some((row) => columns.some((column) => row.cells[column] !== cells[column]))) {
        for (const row of rows)
          warnings.push({
            line: row.line,
            code: 'unrecognized_row',
            message: `Conflicting rows share bitbank order ID ${id}. Review this order on your statement.`,
            messageJa: `注文ID「${id}」の行で内容が異なります。bitbankの注文履歴を確認してください。`,
          });
        continue;
      }
      for (const duplicate of rows.slice(1)) {
        warnings.push({
          line: duplicate.line,
          code: 'assumption',
          message: 'Repeated bitbank order. See line ' + line + '.',
          messageJa: `同じ注文が重複しています。${line}行目を確認してください。`,
        });
        skipped++;
      }
      const side = cells['売/買'];
      if (side !== '買' && side !== '売') {
        warnings.push({
          line,
          code: 'unsupported_type',
          message: 'Expected 買 (buy) or 売 (sell) in 売/買.',
          messageJa:
            '「売/買」欄の売買区分を読み取れません。「買」または「売」を確認してください。',
        });
        continue;
      }
      const ticker = cells['通貨']?.toUpperCase() ?? '';
      const asset = aliases.get(ticker) ?? normalizeTicker(ticker);
      if (!/^[A-Z0-9]+$/.test(ticker) || isFiat(asset)) {
        warnings.push({
          line,
          code: 'unrecognized_row',
          message: 'Expected a crypto asset in 通貨.',
          messageJa: '「通貨」欄の暗号資産の銘柄を確認してください。',
        });
        continue;
      }
      const date = cells['売買日時'] ?? '';
      const timestamp = localDateTime.test(date) && parseTimestamp(date, '+09:00');
      if (!timestamp) {
        warnings.push({
          line,
          code: 'invalid_timestamp',
          message: 'Expected a local Japan date and time in 売買日時.',
          messageJa:
            '「売買日時」欄の日時を読み取れません。日本時間の年月日と時刻を確認してください。',
        });
        continue;
      }
      const qty = positiveDecimal(cells['数量']);
      const price = positiveDecimal(cells['指値価格']);
      if (!qty || !price) {
        warnings.push({
          line,
          code: 'invalid_number',
          message: '数量 and 指値価格 must be positive decimal numbers.',
          messageJa: '「数量」と「指値価格」には、0より大きい数値が必要です。',
        });
        continue;
      }
      const coin = { asset, quantity: qty.toFixed() };
      const yen = { asset: fiatAsset('JPY'), quantity: qty.times(price).toFixed() };
      events.push({
        kind: 'trade',
        id: `bitbank:brokerage:${encodeURIComponent(accountId)}:${encodeURIComponent(id)}`,
        accountId,
        timestamp,
        sourceRef: `line ${line}`,
        sent: side === '買' ? yen : coin,
        received: side === '買' ? coin : yen,
      });
      warnings.push({
        line,
        code: 'assumption',
        message:
          'JPY total calculated from displayed quantity × unit price. Check the settled yen amount on your bitbank statement.',
        messageJa:
          '円換算額はCSVの数量と単価から計算した概算です。bitbankの取引明細で実際の受渡金額を確認してください。',
      });
    }
    warnings.sort((a, b) => a.line! - b.line!);
    return {
      events,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
