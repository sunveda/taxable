import { Decimal } from '@svdt/domain';
import { pageData, utf8Size } from './page-json';
import { parseTimestamp } from './values';

// Saved private GET /v1/me/getexecutions pages. A reply alone does not
// establish the account, product, time zone or fee currency.
export const spotAssets = ['BTC', 'ETH', 'XRP', 'XLM', 'MONA'] as const;
export type BitflyerAsset = (typeof spotAssets)[number];
export type ExecutionZone = 'Z' | '+09:00';
type Position = { page: number; row: number };
export type ExecutionProblem = {
  error:
    | 'files'
    | 'page'
    | 'record'
    | 'duplicate'
    | 'amount'
    | 'date'
    | 'empty'
    | 'failed'
    | 'selection';
  page?: number;
  row?: number;
  first?: Position;
};
type Side = 'BUY' | 'SELL';
type Summary = { side: Side; count: number; size: string; gross: string; commission: string };
export type ExecutionReview = {
  csv: string;
  totals: Summary[];
  fractions: number;
  rows: (Position & {
    time: string;
    side: Side;
    size: string;
    gross: string;
    commission: string;
  })[];
};

const limit = 4 * 1024 * 1024;
const fields = new Set([
  'id',
  'child_order_id',
  'side',
  'price',
  'size',
  'commission',
  'exec_date',
  'child_order_acceptance_id',
]);
const Exact = Decimal.clone({ precision: 64 });
function exactNumber(raw: string) {
  // Reject conversion through Number if it would silently change a digit.
  return (
    /^(?:0|[1-9]\d{0,15})(?:\.\d{1,18})?(?:[eE][+-]?\d{1,2})?$/.test(raw) &&
    Number.isFinite(Number(raw)) &&
    new Exact(raw).equals(String(Number(raw)))
  );
}
function amount(n: unknown): n is number {
  return (
    typeof n === 'number' &&
    n >= 0 &&
    n <= Number.MAX_SAFE_INTEGER &&
    new Exact(n).decimalPlaces() <= 18
  );
}
function order(value: unknown, prefix: string) {
  return (
    typeof value === 'string' &&
    value.startsWith(prefix) &&
    /^[A-Z]{3}\d{8}-\d{6}-\d{6}$/.test(value)
  );
}

export function bitflyerExecutions(
  texts: readonly string[],
  asset: BitflyerAsset,
  zone: ExecutionZone,
): ExecutionReview | ExecutionProblem {
  if (!spotAssets.includes(asset) || (zone !== 'Z' && zone !== '+09:00'))
    return { error: 'selection' };
  if (!texts.length || texts.length > 100) return { error: 'files' };
  const seen = new Map<number, Position>();
  const entries: (ExecutionReview['rows'][number] & { id: number })[] = [];
  let bytes = 0;
  for (const [index, text] of texts.entries()) {
    const page = index + 1;
    if (typeof text !== 'string' || text.length > limit || (bytes += utf8Size(text)) > limit)
      return { error: 'files' };
    let data: unknown;
    try {
      data = pageData(text, exactNumber);
    } catch {
      return { error: 'page', page };
    }
    if (!Array.isArray(data)) return { error: 'page', page };
    for (const [offset, record] of data.entries()) {
      const at = { page, row: offset + 1 };
      if (
        !record ||
        typeof record !== 'object' ||
        Array.isArray(record) ||
        Object.keys(record).some((k) => !fields.has(k))
      )
        return { error: 'record', ...at };
      const {
        id,
        child_order_id,
        child_order_acceptance_id,
        side,
        price,
        size,
        commission,
        exec_date,
      } = record as Record<string, unknown>;
      if (
        typeof id !== 'number' ||
        !Number.isSafeInteger(id) ||
        id < 1 ||
        !order(child_order_id, 'JOR') ||
        !order(child_order_acceptance_id, 'JRF') ||
        (side !== 'BUY' && side !== 'SELL')
      )
        return { error: 'record', ...at };
      const first = seen.get(id);
      if (first) return { error: 'duplicate', ...at, first };
      if (
        !amount(price) ||
        !price ||
        !amount(size) ||
        !size ||
        !amount(commission) ||
        commission >= size
      )
        return { error: 'amount', ...at };
      if (
        typeof exec_date !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|\+09:00)?$/.test(exec_date) ||
        !parseTimestamp(exec_date, zone)
      )
        return { error: 'date', ...at };
      const explicit = exec_date.endsWith('Z') || exec_date.endsWith('+09:00');
      if (explicit && !exec_date.endsWith(zone)) return { error: 'date', ...at };
      const time = explicit ? exec_date : exec_date + zone;
      const gross = new Exact(price).times(size);
      if (gross.dp() > 18 || gross.gte('1e18')) return { error: 'amount', ...at };
      seen.set(id, at);
      entries.push({
        ...at,
        id,
        time,
        side,
        size: new Exact(size).toFixed(),
        gross: gross.toFixed(),
        commission: new Exact(commission).toFixed(),
      });
    }
  }
  if (!entries.length) return { error: 'empty' };
  // All rows have the same offset. Compare fractional seconds before the
  // canonical parser reduces them to milliseconds. Break ties by execution ID.
  const instant = (time: string) => time.slice(0, 19) + time.slice(20, -zone.length).padEnd(9, '0');
  entries.sort((a, b) =>
    instant(a.time) < instant(b.time) ? -1 : instant(a.time) > instant(b.time) ? 1 : a.id - b.id,
  );
  const totals = new Map<Side, Summary>();
  const lines = [
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
  ];
  let fractions = 0;
  const rows: ExecutionReview['rows'] = [];
  for (const { id, ...row } of entries) {
    const { side, time, size, gross, commission } = row;
    const legs = side === 'BUY' ? ['JPY', gross, asset, size] : [asset, size, 'JPY', gross];
    const fee = commission === '0' ? ['', ''] : [asset, commission];
    lines.push([time, 'trade', ...legs, ...fee, 'bitflyer:' + asset + '_JPY:' + id].join(','));
    if (gross.includes('.')) fractions++;
    rows.push(row);
    const summary: Summary = totals.get(side) ?? {
      side,
      count: 0,
      size: '0',
      gross: '0',
      commission: '0',
    };
    summary.count++;
    for (const key of ['size', 'gross', 'commission'] as const)
      summary[key] = new Exact(summary[key]).plus(row[key]).toFixed();
    totals.set(side, summary);
  }
  const csv = lines.join('\r\n') + '\r\n';
  if (csv.length > limit) return { error: 'files' };
  return { csv, rows, fractions, totals: [...totals.values()] };
}
