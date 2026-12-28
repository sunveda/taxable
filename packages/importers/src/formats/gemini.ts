import { dec, isFiat, type AssetAmount, type LedgerEvent } from '@svdt/domain';
import { normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning, type CsvRow } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';
import { parseTimestamp } from '../values';

const reasons = {
  identity: [
    'Check the original Trade ID or transfer hash. Order IDs cannot identify individual fills.',
    '元の取引IDまたは送金ハッシュを確認してください。注文IDだけでは約定を識別できません。',
  ],
  conflict: [
    'Conflicting records share an identifier. Check each source row.',
    '同じ識別子で内容が異なります。該当する各行を確認してください。',
  ],
  duplicate: [
    'Repeated record. Only the first copy was included.',
    '重複した記録です。最初の行だけを取り込みました。',
  ],
  time: [
    'Use a year-first date and a 24-hour UTC clock.',
    '日付は年から始め、時刻はUTCの24時間表記にしてください。',
  ],
  amount: [
    'Check the signed amount, currency and fee columns. Preserve all decimal places.',
    '数量の符号、通貨、手数料の列を確認し、小数点以下を省略しないでください。',
  ],
  unsupported: [
    'Check the transaction type, specification, symbol and direction. Review omitted activity separately.',
    '取引の種類、内容、通貨ペア、入出金の方向を確認してください。除外された取引は別途確認が必要です。',
  ],
} as const;
function issue(line: number, reason: keyof typeof reasons): ImportWarning {
  const [message, messageJa] = reasons[reason];
  const code =
    reason === 'duplicate'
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

type Column = { key: string; unit: string; fee: boolean };
type Leg = { unit: string; debit: boolean; amount: AssetAmount };
function columns(header: string[]) {
  const fields: Column[] = [];
  const unknown: string[] = [];
  for (const key of header) {
    const amount = /^([A-Z0-9]{1,32}) Amount \1$/.exec(key);
    const fee = /^Fee \(([A-Z0-9]{1,32})\) \1$/.exec(key);
    const unit = (amount ?? fee)?.[1];
    if (unit) fields.push({ key, unit, fee: !!fee });
    else if (key !== 'Trading Fee Rate (bps)' && /amount|fee|commission/i.test(key))
      unknown.push(key);
  }
  const names = new Set(header);
  const incomplete =
    names.has('') ||
    fields.some(
      ({ unit }) =>
        !names.has(unit + ' Amount ' + unit) || !names.has('Fee (' + unit + ') ' + unit),
    );
  return { fields, unknown, incomplete };
}

// The workbook converter must not forward unidentified cells. Flag populated
// financial columns for local review instead of silently dropping potential fees.
export function geminiWorkbookFields(header: string[]) {
  const { fields, unknown } = columns(header);
  const allowed = new Set([
    ...geminiCsv.requiredColumns,
    'Deposit Tx Output',
    'Withdrawal Tx Output',
    ...fields.map(({ key }) => key),
  ]);
  const review = new Set(unknown);
  return {
    hasAmount: fields.some((field) => !field.fee),
    keep: header.flatMap((name, i) => (allowed.has(name) ? [i] : [])),
    review: header.flatMap((name, i) => (review.has(name) ? [i] : [])),
  };
}

// CSV copies may preserve accounting parentheses and currency display formats.
function leg(raw: string, unit: string): Leg | null {
  const parentheses = raw.startsWith('(') && raw.endsWith(')');
  const text = parentheses ? raw.slice(1, -1).trim() : raw;
  if (text.length > 150) return null;
  const m = /^([+-]?)(\$?)((?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)(?:\s+([a-z0-9]+))?$/i.exec(
    text,
  );
  if (
    !m ||
    (parentheses && m[1]) ||
    (m[2] && unit !== 'USD') ||
    (m[4] && m[4].toUpperCase() !== unit)
  )
    return null;
  const value = dec(m[3]!.replace(/,/g, ''));
  return {
    unit,
    debit: parentheses || m[1] === '-',
    amount: { asset: normalizeTicker(unit), quantity: value.toFixed() },
  };
}

function reference(cells: CsvRow['cells']) {
  const trade = cells['Trade ID'];
  if (trade)
    return /^(?:\d+|[a-z0-9]+(?:-[a-z0-9]+)+)$/i.test(trade) && trade.length <= 100
      ? 'fill:' + trade
      : null;
  const credit = cells.Type === 'Credit';
  if (!credit && cells.Type !== 'Debit') return null;
  const tx = cells['Tx Hash'];
  const output = cells[credit ? 'Deposit Tx Output' : 'Withdrawal Tx Output'] ?? '';
  if (!tx || !/^[a-z0-9]{16,128}$/i.test(tx) || !/^\d{0,16}$/.test(output)) return null;
  return (credit ? 'in:' : 'out:') + tx + ':' + output;
}

function parseRow(
  row: CsvRow,
  id: string,
  accountId: string,
  layout: ReturnType<typeof columns>,
): LedgerEvent | 'time' | 'amount' | 'unsupported' {
  const { cells, line } = row;
  const date = cells.Date!,
    time = cells['Time (UTC)']!;
  if (
    !/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(date) ||
    !/^\d{1,2}:\d\d(?::\d\d(?:\.\d{1,3})?)?$/.test(time)
  )
    return 'time';
  const timestamp = parseTimestamp(date + ' ' + time, 'Z');
  if (!timestamp) return 'time';
  const base = { id, accountId, timestamp, sourceRef: 'line ' + line };
  if (layout.incomplete || layout.unknown.some((key) => cells[key])) return 'unsupported';
  const amounts: Leg[] = [];
  let fee: AssetAmount | undefined;
  for (const { key, unit, fee: isFee } of layout.fields) {
    if (!cells[key]) continue;
    const value = leg(cells[key], unit);
    if (!value) return 'amount';
    if (value.amount.quantity === '0') continue;
    if (isFee) {
      if (fee || !value.debit) return 'unsupported';
      fee = value.amount;
    } else amounts.push(value);
  }
  const { Type: type, Symbol: symbol, Specification: spec } = cells;
  if (!cells['Trade ID'] && amounts.length === 1 && !fee) {
    const value = amounts[0]!;
    if (value.unit !== symbol || isFiat(value.amount.asset)) return 'unsupported';
    if (type === 'Credit' && spec === 'Deposit' && !value.debit)
      return { ...base, kind: 'external_deposit', received: value.amount };
    if (type === 'Debit' && spec === 'Withdrawal' && value.debit)
      return { ...base, kind: 'external_withdrawal', sent: value.amount };
    return 'unsupported';
  }
  if (
    !cells['Trade ID'] ||
    spec !== 'Exchange' ||
    (type !== 'Buy' && type !== 'Sell') ||
    amounts.length !== 2
  )
    return 'unsupported';
  const sent = amounts.find((v) => v.debit),
    received = amounts.find((v) => !v.debit);
  if (!sent || !received || sent.amount.asset === received.amount.asset) return 'unsupported';
  const [asset, quote] = type === 'Buy' ? [received, sent] : [sent, received];
  if (isFiat(asset.amount.asset) || symbol !== asset.unit + quote.unit) return 'unsupported';
  return {
    ...base,
    kind: 'trade',
    sent: sent.amount,
    received: received.amount,
    ...(fee ? { fee } : {}),
  };
}

export const geminiCsv: CsvImporter = {
  id: 'gemini.exchange.csv.v1',
  name: 'Gemini Exchange Transaction History (CSV)',
  markets: ['us'],
  requiredColumns: [
    'Date',
    'Time (UTC)',
    'Type',
    'Symbol',
    'Specification',
    'Trade ID',
    'Order ID',
    'Tx Hash',
  ],
  format: {
    status: 'unverified',
    sources: [
      'https://support.gemini.com/hc/en-us/articles/209113526-How-can-I-view-my-transaction-history',
      'https://rdrr.io/cran/cryptoTax/man/data_gemini.html',
      'https://cryptotaxowl.com/export/gemini',
    ],
    notes:
      'Synthetic CSV copies of the exchange worksheet. Review all dates, digits and separate fee debits.',
  },
  parse(table, { accountId }) {
    assertUniqueColumns(table, new Set(table.header.filter(Boolean)), 'Gemini');
    const layout = columns(table.header);
    const events: LedgerEvent[] = [],
      warnings: ImportWarning[] = [];
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    const groups = new Map<string, CsvRow[]>();
    let skipped = 0;
    for (const row of table.rows) {
      const ref = reference(row.cells);
      if (!ref) {
        warnings.push(issue(row.line, 'identity'));
        continue;
      }
      const group = groups.get(ref);
      if (group) group.push(row);
      else groups.set(ref, [row]);
    }
    for (const [ref, rows] of groups) {
      const id = 'gemini:' + encodeURIComponent(accountId) + ':' + ref;
      const first = rows[0]!;
      const inconsistent = rows.some(
        (r) => r.hasExtraValues || table.header.some((key) => r.cells[key] !== first.cells[key]),
      );
      const event = inconsistent ? 'conflict' : parseRow(first, id, accountId, layout);
      if (typeof event === 'string') {
        for (const { line, hasExtraValues } of rows) {
          priorEventIdsByLine.set(line, [id]);
          warnings.push(
            hasExtraValues
              ? { ...extraValuesWarning(line), messageJa: extraValuesWarning(line, 'ja').message }
              : issue(line, event),
          );
        }
        continue;
      }
      events.push(event);
      for (const row of rows.slice(1)) {
        warnings.push(issue(row.line, 'duplicate'));
        skipped++;
      }
    }
    return {
      events,
      warnings,
      priorEventIdsByLine,
      stats: { rows: table.rows.length, imported: events.length, skipped },
    };
  },
};
