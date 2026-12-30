import { Decimal, dec } from '@svdt/domain';
import { isFiatTicker } from './assets';
import { parseTimestamp } from './values';

// Browser-only conversion of saved Advanced Trade List Fills responses.
// No API keys, user IDs, portfolio IDs or pagination tokens leave this adapter.
type Problem =
  | 'size'
  | 'page'
  | 'proof'
  | 'mixed'
  | 'fill'
  | 'amount'
  | 'fees'
  | 'conflict'
  | 'empty'
  | 'failed';
type Position = { page: number; row: number };
export type FillError = { error: Problem; page?: number; row?: number; first?: Position };
type Execution = {
  asset: string;
  side: 'BUY' | 'SELL';
  time: string;
  quantity: string;
  price: string;
  gross: string;
  commission: string;
};
type Summary = Pick<Execution, 'asset' | 'side' | 'gross' | 'quantity' | 'commission'> & {
  count: number;
};
export interface FillReview {
  rows: (Execution & { position: Position; repeats: Position[] })[];
  totals: Summary[];
  pages: { rows: number; repeats: number; cursor: boolean }[];
  repeats: number;
  hasCommission: boolean;
  csv: string;
}

type RecordValue = Record<string, unknown>;
function object(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pageData(text: string): unknown {
  const data: unknown = JSON.parse(text);
  // JSON.parse retains only the last occurrence. Check object keys in the
  // already-valid source too, including escape-equivalent spellings.
  const scopes: Set<string>[] = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/g)) {
    if (token[0] === '{') {
      if (scopes.length >= 8) return null;
      scopes.push(new Set());
    } else if (token[0] === '}') scopes.pop();
    else if (token[1]) {
      const key: string = JSON.parse(token[0].slice(0, -token[1].length));
      const keys = scopes.at(-1)!;
      if (keys.has(key)) return null;
      keys.add(key);
    }
  }
  return data;
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
function decimal(raw: unknown) {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/.test(raw)) return null;
  const n = dec(raw);
  return n.sd() <= 30 ? n : null;
}

const fields = new Set([
  'entry_id',
  'trade_id',
  'order_id',
  'trade_time',
  'trade_type',
  'price',
  'size',
  'commission',
  'product_id',
  'sequence_timestamp',
  'liquidity_indicator',
  'size_in_quote',
  'user_id',
  'side',
  'retail_portfolio_id',
  'fillSource',
  'fill_source',
  'commission_detail_total',
  'order_data_source',
  'future_legs',
]);
const charges = new Set([
  'gst_commission',
  'withholding_commission',
  'client_commission',
  'venue_commission',
  'regulatory_commission',
  'clearing_commission',
]);

function execution(row: RecordValue): Execution | 'fill' | 'amount' | 'fees' {
  const { side, trade_time: time, product_id: product, future_legs: legs } = row;
  const pair = typeof product === 'string' ? /^([A-Z0-9]{1,20})-USD$/.exec(product) : null;
  if (
    !pair ||
    !/[A-Z]/.test(pair[1]!) ||
    isFiatTicker(pair[1]!) ||
    Object.keys(row).some((key) => !fields.has(key)) ||
    row.trade_type !== 'FILL' ||
    row.size_in_quote !== false ||
    (legs !== undefined && (!Array.isArray(legs) || legs.length > 0)) ||
    (side !== 'BUY' && side !== 'SELL') ||
    typeof time !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(time) ||
    !parseTimestamp(time, 'Z')
  )
    return 'fill';
  const price = decimal(row.price),
    qty = decimal(row.size);
  if (!price || price.isZero() || !qty || qty.isZero()) return 'amount';
  const gross = price.times(qty);
  const fee = decimal(row.commission);
  if (!fee || fee.gte(gross)) return 'fees';
  const detail = row.commission_detail_total;
  if (
    detail !== undefined &&
    (!object(detail) ||
      !decimal(detail.total_commission)?.eq(fee) ||
      Object.keys(detail).some(
        (k) => k !== 'total_commission' && (!charges.has(k) || !decimal(detail[k])?.isZero()),
      ))
  )
    return 'fees';
  const fraction = (/\.(\d+)/.exec(time)?.[1] ?? '').padEnd(9, '0');
  return {
    asset: pair[1]!,
    side,
    time: time.slice(0, 19) + '.' + fraction + 'Z',
    price: price.toFixed(),
    quantity: qty.toFixed(),
    gross: gross.toFixed(),
    commission: fee.toFixed(),
  };
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const maxBytes = 4 * 1024 * 1024;
// Thirty significant digits per factor, up to 36 integer and 36 fractional
// digits in a product. Allow additional places for the sum of all fills.
const Total = Decimal.clone({ precision: 80 });

export function coinbaseFills(pages: string[]): FillReview | FillError {
  // The file reader enforces the byte limit before decoding. Bound direct calls too.
  if (
    !pages.length ||
    pages.length > 100 ||
    pages.reduce((n, text) => n + text.length, 0) > maxBytes
  )
    return { error: 'size' };
  const seen = new Map<
    string,
    { trade: string; fill: Execution; position: Position; repeats: Position[] }
  >();
  const trades = new Map<string, string>();
  const summaries: FillReview['pages'] = [];
  let account: string | undefined;
  let repeats = 0;
  for (const [index, text] of pages.entries()) {
    const page = index + 1;
    let value: unknown;
    try {
      value = pageData(text);
    } catch {
      return { error: 'page', page };
    }
    if (
      !object(value) ||
      !Array.isArray(value.fills) ||
      Object.keys(value).some(
        (key) => !['fills', 'cursor', 'proof_token_required'].includes(key),
      ) ||
      (value.cursor !== undefined && typeof value.cursor !== 'string')
    )
      return { error: 'page', page };
    if (value.proof_token_required !== undefined && value.proof_token_required !== false)
      return { error: 'proof', page };
    const summary = { rows: value.fills.length, repeats: 0, cursor: Boolean(value.cursor) };
    summaries.push(summary);
    for (const [i, record] of value.fills.entries()) {
      const position = { page, row: i + 1 };
      if (
        !object(record) ||
        !identifier(record.entry_id) ||
        !identifier(record.trade_id) ||
        !identifier(record.order_id) ||
        !identifier(record.user_id) ||
        !identifier(record.retail_portfolio_id)
      )
        return { error: 'fill', ...position };
      const owner = record.user_id + ':' + record.retail_portfolio_id;
      account ??= owner;
      if (account !== owner) return { error: 'mixed', ...position };
      const fill = execution(record);
      if (typeof fill === 'string') return { error: fill, ...position };
      const id = record.entry_id;
      const trade = record.order_id + ':' + record.trade_id;
      const oldId = trades.get(trade);
      const prior = seen.get(id) ?? (oldId ? seen.get(oldId) : undefined);
      if (prior) {
        if (
          oldId !== id ||
          prior.trade !== trade ||
          JSON.stringify(prior.fill) !== JSON.stringify(fill)
        )
          return { error: 'conflict', ...position, first: prior.position };
        prior.repeats.push(position);
        repeats++;
        summary.repeats++;
      } else {
        seen.set(id, { trade, fill, position, repeats: [] });
        trades.set(trade, id);
      }
    }
  }
  if (!seen.size) return { error: 'empty' };
  const rows: FillReview['rows'] = [];
  const groups = new Map<string, Summary>();
  const lines = [
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
  ];
  for (const [id, entry] of [...seen].sort(
    ([a, x], [b, y]) => compare(x.fill.time, y.fill.time) || compare(a, b),
  )) {
    const { fill, position, repeats: copies } = entry;
    rows.push({ ...fill, position, repeats: copies });
    const { time, asset, side, quantity, gross, commission } = fill;
    const legs = side === 'BUY' ? ['USD', gross, asset, quantity] : [asset, quantity, 'USD', gross];
    const fee = commission === '0' ? ['', ''] : ['USD', commission];
    lines.push([time, 'trade', ...legs, ...fee, 'cb-advanced:' + id].join(','));
    const key = asset + ':' + side;
    const group = groups.get(key) ?? {
      asset,
      side,
      count: 0,
      quantity: '0',
      gross: '0',
      commission: '0',
    };
    group.count++;
    for (const field of ['quantity', 'gross', 'commission'] as const)
      group[field] = new Total(group[field]).plus(fill[field]).toFixed();
    groups.set(key, group);
  }
  const csv = lines.join('\r\n') + '\r\n';
  if (csv.length > maxBytes) return { error: 'size' };
  const totals = [...groups].sort(([a], [b]) => compare(a, b)).map(([, group]) => group);
  return {
    csv,
    rows,
    totals,
    pages: summaries,
    repeats,
    hasCommission: totals.some((g) => g.commission !== '0'),
  };
}
