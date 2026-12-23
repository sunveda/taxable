import { dec, fiatAsset, isFiat, type LedgerEvent } from '@svdt/domain';
import { normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning, type CsvRow, type CsvTable } from '../csv';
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

// The same account can have both an order and a fill with the same number.
// Validate the whole group before accepting a copy, regardless of row order.
function reviewRows(table: CsvTable, accountId: string, kind: 'brokerage' | 'execution') {
  const brokerage = kind === 'brokerage';
  const required = brokerage ? columns : executionColumns;
  assertUniqueColumns(table, new Set<string>(required), 'bitbank');
  const groups = new Map<string, CsvRow[]>();
  const warnings: ImportWarning[] = [];
  const priorEventIdsByLine = new Map<number, readonly string[]>();
  const candidates: { eventId: string; row: CsvRow }[] = [];
  let skipped = 0;
  for (const row of table.rows) {
    const id = row.cells[brokerage ? '注文ID' : '取引id'];
    if (!id || (!brokerage && !/^\d+$/.test(id))) {
      warnings.push({
        line: row.line,
        code: 'unrecognized_row',
        message: brokerage
          ? 'Missing bitbank order ID (注文ID).'
          : 'Missing or invalid bitbank execution ID.',
        messageJa: brokerage ? '注文IDが空欄です。' : '取引idには約定ごとの番号が必要です。',
      });
      continue;
    }
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  for (const [id, rows] of groups) {
    const first = rows[0]!;
    const eventId = `bitbank:${kind}:${encodeURIComponent(accountId)}:${encodeURIComponent(id)}`;
    if (
      rows.some(
        (row) => row.hasExtraValues || required.some((col) => row.cells[col] !== first.cells[col]),
      )
    ) {
      for (const { line, hasExtraValues } of rows) {
        priorEventIdsByLine.set(line, [eventId]);
        warnings.push(
          hasExtraValues
            ? {
                ...extraValuesWarning(line),
                messageJa: extraValuesWarning(line, 'ja').message,
              }
            : {
                line,
                code: 'unrecognized_row',
                message: brokerage
                  ? `Conflicting rows share bitbank order ID ${id}. Review this order on your statement.`
                  : `Conflicting rows share bitbank execution ID ${id}.`,
                messageJa: brokerage
                  ? `注文ID「${id}」の行で内容が異なります。bitbankの注文履歴を確認してください。`
                  : `取引id「${id}」が同じ行で約定内容が一致しません。`,
              },
        );
      }
      continue;
    }
    for (const duplicate of rows.slice(1)) {
      warnings.push({
        line: duplicate.line,
        code: 'assumption',
        message: brokerage
          ? `Repeated bitbank order. See line ${first.line}.`
          : `Duplicate of the execution on line ${first.line}.`,
        messageJa: brokerage
          ? `同じ注文が重複しています。${first.line}行目を確認してください。`
          : `${first.line}行目と同じ約定が重複しています。`,
      });
      skipped++;
    }
    // Only unresolved rows retain a pointer to their earlier import.
    priorEventIdsByLine.set(first.line, [eventId]);
    candidates.push({ eventId, row: first });
  }
  return { warnings, priorEventIdsByLine, candidates, skipped };
}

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
    const { warnings, priorEventIdsByLine, candidates, skipped } = reviewRows(
      table,
      accountId,
      'brokerage',
    );
    for (const {
      eventId,
      row: { line, cells },
    } of candidates) {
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
      priorEventIdsByLine.delete(line);
      events.push({
        kind: 'trade',
        id: eventId,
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
      priorEventIdsByLine,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};

const executionColumns = [
  '注文id',
  '取引id',
  '通貨ペア',
  '現物/信用',
  'タイプ',
  '売/買',
  '数量',
  '価格',
  '実現損益',
  '発生手数料',
  '実現手数料',
  '実現利息',
  'm/t',
  '取引日時',
] as const;

function signedDecimal(cell: string | undefined) {
  return cell && /^-?\d+(?:\.\d+)?$/.test(cell) ? dec(cell) : null;
}

export const bitbankExecutionCsv: CsvImporter = {
  id: 'bitbank.executions.csv.v1',
  name: 'bitbank 取引所 約定履歴 (JPY spot fills)',
  markets: ['jp'],
  requiredColumns: executionColumns,
  format: {
    status: 'unverified',
    sources: [
      'https://support.bitbank.cc/hc/ja/articles/360038712134',
      'https://cryptolinc.com/blog/bitbank-pl-calculation',
      'https://github.com/bitbankinc/bitbank-api-docs/blob/master/rest-api_JP.md',
      'https://support.bitbank.cc/hc/ja/articles/360039188614',
    ],
    notes:
      'Fourteen-column spot and margin export. Only yen-quoted spot executions are normalized. Tested with synthetic rows and published examples.',
  },
  parse(table, { accountId }) {
    const events: LedgerEvent[] = [];
    const { warnings, priorEventIdsByLine, candidates, skipped } = reviewRows(
      table,
      accountId,
      'execution',
    );
    for (const {
      eventId,
      row: { line, cells },
    } of candidates) {
      const warn = (code: ImportWarning['code'], message: string, messageJa: string) =>
        warnings.push({ line, code, message, messageJa });
      if (cells['現物/信用'] !== '現物') {
        warn(
          'unsupported_type',
          'Only spot (現物) executions can be imported here.',
          '現物取引のみ取り込めます。信用取引などは別途確認してください。',
        );
        continue;
      }
      const pair = /^([a-z0-9]+)_jpy$/i.exec(cells['通貨ペア'] ?? '');
      const ticker = pair?.[1]?.toUpperCase();
      if (!ticker || isFiat(normalizeTicker(ticker))) {
        warn(
          'unsupported_type',
          'Expected a crypto/JPY execution pair.',
          '円建ての暗号資産の通貨ペアを確認してください。',
        );
        continue;
      }
      const side = cells['売/買'];
      if (side !== 'buy' && side !== 'sell') {
        warn(
          'unsupported_type',
          'Unknown execution side. Expected buy or sell.',
          '「売/買」欄はbuyまたはsellである必要があります。',
        );
        continue;
      }
      const date = cells['取引日時'] ?? '';
      const timestamp = localDateTime.test(date) && parseTimestamp(date, '+09:00');
      if (!timestamp) {
        warn(
          'invalid_timestamp',
          'Invalid local Japan execution time.',
          '「取引日時」欄の日本時間を確認してください。',
        );
        continue;
      }
      const quantity = positiveDecimal(cells['数量']);
      const price = positiveDecimal(cells['価格']);
      const fee = signedDecimal(cells['実現手数料']);
      const occurred = signedDecimal(cells['発生手数料']);
      if (!quantity || !price || !fee || !occurred) {
        warn(
          'invalid_number',
          'Expected positive quantity and price and two numeric fee fields.',
          '数量と価格には正の数、発生手数料と実現手数料には数値が必要です。',
        );
        continue;
      }
      if (
        !fee.eq(occurred) ||
        ['実現損益', '実現利息'].some((col) => cells[col] && !signedDecimal(cells[col])?.isZero())
      ) {
        warn(
          'unrecognized_row',
          'The fees or margin amounts are inconsistent with a spot fill.',
          '現物取引の手数料、実現損益、実現利息が整合していません。',
        );
        continue;
      }
      const gross = quantity.times(price);
      const buy = side === 'buy';
      const settlement = buy ? gross.plus(fee) : gross.minus(fee);
      if (settlement.lte(0)) {
        warn(
          'invalid_number',
          'Fee would consume or reverse the entire yen settlement.',
          '手数料を含めた円の受渡額を確認してください。',
        );
        continue;
      }
      const coin = {
        asset: aliases.get(ticker) ?? normalizeTicker(ticker),
        quantity: quantity.toFixed(),
      };
      const yen = {
        asset: fiatAsset('JPY'),
        quantity: (fee.lt(0) ? settlement : gross).toFixed(),
      };
      priorEventIdsByLine.delete(line);
      events.push({
        kind: 'trade',
        id: eventId,
        accountId,
        timestamp,
        sent: buy ? yen : coin,
        received: buy ? coin : yen,
        ...(fee.gt(0) ? { fee: { asset: fiatAsset('JPY'), quantity: fee.toFixed() } } : {}),
        sourceRef: `line ${line}`,
      });
    }
    warnings.sort((a, b) => a.line! - b.line!);
    return {
      events,
      priorEventIdsByLine,
      warnings,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
