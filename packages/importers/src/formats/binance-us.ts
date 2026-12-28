import { dec, isFiat, type AssetAmount, type LedgerEvent } from '@svdt/domain';
import { normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning, type CsvRow } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp } from '../values';

const requiredColumns = [
  'Time',
  'Category',
  'Operation',
  'Primary_Asset',
  'Realized_Amount_For_Primary_Asset',
  'Quote_Asset',
  'Realized_Amount_For_Quote_Asset',
  'Fee_Asset',
  'Realized_Amount_For_Fee_Asset',
];
type Leg = { amount: AssetAmount; debit: boolean; usd?: string };
const aliases = (column: string) => column.replace(/^(User|Transaction|Order)_ID$/, '$1_Id');
const present = (raw?: string) => (raw && raw.toUpperCase() !== 'NULL' ? raw : '');
const numberCell = (raw: string) =>
  /^[+-]?(?:\d{1,60}(?:\.\d{1,60})?|\.\d{1,60})$/.test(raw) ? dec(raw) : null;

// A missing leg and a malformed leg must not be interchangeable.
function leg(
  cells: CsvRow['cells'],
  name: 'Primary' | 'Base' | 'Quote' | 'Fee',
): Leg | null | undefined {
  const column = name + '_Asset';
  const amount = 'Realized_Amount_For_' + column;
  const symbol = present(cells[column]);
  const quantity = present(cells[amount]);
  const valuation = present(cells[amount + '_In_USD_Value']);
  const usd = valuation ? numberCell(valuation) : undefined;
  if (usd === null) return null;
  if (!symbol && !quantity && !usd?.abs().gt(0)) return undefined;
  const q = numberCell(quantity);
  if (!q) return null;
  if (name === 'Fee' && q.isZero()) return usd && !usd.isZero() ? null : undefined;
  if (q.isZero() || !/^[a-z0-9]{1,32}$/i.test(symbol)) return null;
  return {
    amount: { asset: normalizeTicker(symbol), quantity: q.abs().toFixed() },
    debit: q.lt(0),
    ...(usd?.gt(0) ? { usd: usd.toFixed() } : {}),
  };
}

const problems = {
  id: [
    'Missing or invalid transaction ID. An order can have multiple fills.',
    '取引IDがないか、形式が不正です。1件の注文に複数の約定が含まれる場合があります。',
  ],
  accounts: [
    'Separate the report by Binance.US user ID before importing.',
    'Binance.USのユーザーIDごとにファイルを分けてください。',
  ],
  conflict: [
    'Conflicting rows share one transaction ID. Check the original report.',
    '同じ取引IDの内容が異なります。元のレポートを確認してください。',
  ],
  duplicate: [
    'Repeated transaction. Only the first copy was imported.',
    '同じ取引が重複しています。最初の行だけを取り込みました。',
  ],
  time: ['Invalid Binance.US timestamp.', 'Binance.USの日時が不正です。'],
  zone: [
    'Assumed UTC for times without an offset. Verify the report time zone.',
    '時差がない日時はUTCとして扱いました。レポートのタイムゾーンを確認してください。',
  ],
  amount: [
    'Check the asset, amount and reported USD value for each leg.',
    '各項目の通貨、数量、米ドル換算額を確認してください。',
  ],
  unsupported: [
    'Unsupported operation or ambiguous asset directions. Check the report before using canonical CSV.',
    '未対応の取引、または入出金の方向が不明です。元のレポートを確認してから標準CSVを使ってください。',
  ],
} as const;

function warning(line: number | null, reason: keyof typeof problems): ImportWarning {
  const [message, messageJa] = problems[reason];
  const code =
    reason === 'zone' || reason === 'duplicate'
      ? 'assumption'
      : reason === 'time'
        ? 'invalid_timestamp'
        : reason === 'amount'
          ? 'invalid_number'
          : reason === 'unsupported'
            ? 'unsupported_type'
            : 'unrecognized_row';
  return { line, code, message, messageJa };
}

function movement(
  row: CsvRow,
  id: string,
  accountId: string,
  timestamp: string,
): LedgerEvent | 'amount' | 'unsupported' {
  const { cells, line } = row;
  const base = { id, accountId, timestamp, sourceRef: 'line ' + line };
  const category = cells.Category!.toLowerCase();
  const op = cells.Operation!.toLowerCase();
  const primary = leg(cells, 'Primary'),
    baseAsset = leg(cells, 'Base'),
    quote = leg(cells, 'Quote'),
    fee = leg(cells, 'Fee');
  if (primary === null || baseAsset === null || quote === null || fee === null) return 'amount';
  if (primary && !baseAsset && !quote && !fee && !isFiat(primary.amount.asset)) {
    const { amount, debit, usd } = primary;
    if (op === 'deposit' && category === op && !debit)
      return { ...base, kind: 'external_deposit', received: amount };
    if (op === 'withdrawal' && category === op && debit)
      return { ...base, kind: 'external_withdrawal', sent: amount };
    if (
      ['staking reward', 'staking rewards'].includes(op) &&
      [op, 'staking', 'distribution'].includes(category) &&
      !debit
    )
      return {
        ...base,
        kind: 'income',
        incomeType: 'staking',
        received: { ...amount, ...(usd ? { value: { currency: 'USD', amount: usd } } : {}) },
      };
    return 'unsupported';
  }
  if (
    !['buy', 'sell', 'trade', 'convert'].includes(op) ||
    ![op, 'spot', 'spot trading', 'trade'].includes(category)
  )
    return 'unsupported';
  const legs = [primary, baseAsset, quote].filter((a): a is Leg => !!a);
  const [a, b] = legs;
  if (
    legs.length !== 2 ||
    !a ||
    !b ||
    a.amount.asset === b.amount.asset ||
    (isFiat(a.amount.asset) && isFiat(b.amount.asset))
  )
    return 'unsupported';

  // Signed reports identify the debit directly. Some direct USD purchases
  // put the dollars first and print both amounts as positive magnitudes.
  let sent: Leg, received: Leg;
  if (a.debit !== b.debit) [sent, received] = a.debit ? [a, b] : [b, a];
  else if (
    !a.debit &&
    category === op &&
    (op === 'buy' || op === 'sell') &&
    baseAsset &&
    quote &&
    [a, b].some((l) => l.amount.asset === 'fiat:USD')
  ) {
    [sent, received] = (a.amount.asset === 'fiat:USD') === (op === 'buy') ? [a, b] : [b, a];
  } else return 'unsupported';
  if (
    (op === 'buy' && isFiat(received.amount.asset)) ||
    (op === 'sell' && isFiat(sent.amount.asset))
  )
    return 'unsupported';
  return {
    ...base,
    kind: 'trade',
    sent: sent.amount,
    received: received.amount,
    ...(fee ? { fee: fee.amount } : {}),
  };
}

export const binanceUsCsv: CsvImporter = {
  id: 'binance-us.tax.csv.v1',
  name: 'Binance.US tax report (CSV)',
  markets: ['us'],
  requiredColumns,
  format: {
    status: 'unverified',
    sources: [
      'https://support.binance.us/en/articles/9842967-how-to-download-your-transaction-history-or-tax-report',
      'https://daybook.griffen.codes/docs/source-adapters',
      'https://discuss.koinly.io/t/binance-us-unknown-binance-operation-buy/15738',
    ],
    notes:
      'Synthetic fixtures only. Assumes UTC for unzoned timestamps. Review separately stated fees and trade directions.',
  },
  parse(table, { accountId }) {
    const header = table.header.map(aliases);
    const amountColumns = new Set(
      ['Primary', 'Base', 'Quote', 'Fee'].flatMap((name) => [
        name + '_Asset',
        'Realized_Amount_For_' + name + '_Asset',
        'Realized_Amount_For_' + name + '_Asset_In_USD_Value',
      ]),
    );
    const unknownAmounts = table.header.filter(
      (name) => /_asset$|^realized_amount_for_/i.test(name) && !amountColumns.has(name),
    );
    assertUniqueColumns({ ...table, header }, new Set(header.filter(Boolean)), 'Binance.US');
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    const groups = new Map<string, CsvRow[]>();
    let skipped = 0,
      assumedUtc = false;
    const users = new Set(table.rows.map(({ cells }) => present(cells.User_Id ?? cells.User_ID)));
    for (const row of table.rows) {
      const { cells, line } = row;
      if (users.size > 1) {
        warnings.push(warning(line, 'accounts'));
        continue;
      }
      const tx = present(cells.Transaction_Id ?? cells.Transaction_ID);
      if (!/^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(tx)) {
        warnings.push(warning(line, 'id'));
        continue;
      }
      const group = groups.get(tx);
      if (group) group.push(row);
      else groups.set(tx, [row]);
    }
    for (const [tx, rows] of groups) {
      const id = 'binance-us:' + encodeURIComponent(accountId) + ':' + encodeURIComponent(tx);
      const first = rows[0]!;
      if (
        rows.some(
          (r) => r.hasExtraValues || table.header.some((h) => r.cells[h] !== first.cells[h]),
        )
      ) {
        for (const { line, hasExtraValues } of rows) {
          priorEventIdsByLine.set(line, [id]);
          warnings.push(
            hasExtraValues
              ? { ...extraValuesWarning(line), messageJa: extraValuesWarning(line, 'ja').message }
              : warning(line, 'conflict'),
          );
        }
        continue;
      }
      const time = first.cells.Time!;
      const timestamp = parseTimestamp(time, 'Z');
      const event = unknownAmounts.some((key) => present(first.cells[key]))
        ? 'unsupported'
        : timestamp
          ? movement(first, id, accountId, timestamp)
          : 'time';
      if (typeof event === 'string') {
        for (const { line } of rows) {
          priorEventIdsByLine.set(line, [id]);
          warnings.push(warning(line, event));
        }
        continue;
      }
      if (!/(Z|UTC|[+-]\d{2}:?\d{2})$/i.test(time)) assumedUtc = true;
      events.push(event);
      for (const { line } of rows.slice(1)) {
        skipped++;
        warnings.push(warning(line, 'duplicate'));
      }
    }
    if (assumedUtc) warnings.push(warning(null, 'zone'));
    return {
      events,
      warnings,
      priorEventIdsByLine,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
