import { Decimal, dec, sum } from '@svdt/domain';
import { isFiatTicker } from './assets';
import { parseTimestamp } from './values';

// Local, experimental adapter for saved Get Crypto Orders pages. No URL is followed.
type Problem =
  | 'page'
  | 'order'
  | 'amount'
  | 'charges'
  | 'state'
  | 'precision'
  | 'mixed'
  | 'conflict'
  | 'empty'
  | 'size';
interface Position {
  page: number;
  row: number;
}
interface PageReview {
  page: number;
  orders: number;
  executions: number;
  unfilled: number;
  repeats: { row: number; first: Position }[];
}
interface OrderDifference {
  fields: ('asset' | 'side' | 'state' | 'count')[];
  fill?: {
    sequence: number;
    first: number | null;
    other: number | null;
    fields: ('time' | 'price' | 'quantity')[];
  };
}
interface QuantityMismatch {
  count: number;
  sum: 'below' | 'above';
}
export interface RobinhoodError {
  mismatch?: QuantityMismatch;
  difference?: OrderDifference;
  first?: Position;
  error: Problem;
  page?: number;
  row?: number;
}
interface Fill {
  time: string;
  quantity: string;
  price: string;
  usd: string;
}
interface Order {
  id: string;
  side: 'buy' | 'sell';
  asset: string;
  state: string;
  fills: Fill[];
}
interface FillPosition extends Position {
  execution: number;
}
interface FillTrace {
  source: FillPosition;
  repeats: FillPosition[];
}
interface Execution extends Fill {
  id: string;
  asset: string;
  side: Order['side'];
  canceled: boolean;
}
interface ExecutionGroup {
  asset: string;
  side: Order['side'];
  quantity: string;
  usd: string;
  orders: number;
  canceledWithFills: number;
  rows: Execution[];
}
export interface RobinhoodReport {
  origins: Record<string, FillTrace>;
  pages: PageReview[];
  csv: string;
  rows: Execution[];
  groups: ExecutionGroup[];
  orders: number;
  duplicates: number;
  unfilled: number;
  canceledWithFills: number;
  paginated: boolean;
}
class Invalid {
  constructor(readonly error: Problem) {}
}
function fail(error: Problem): never {
  throw new Invalid(error);
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('order');
  return value as Record<string, unknown>;
}

const amounts = new Set([
  'quantity',
  'effective_price',
  'filled_asset_quantity',
  'fee_charged',
  'tax_withheld_amount',
  'estimated_fee_remaining',
  'estimated_tax_withholding_amount_remaining',
]);
function parse(page: string): unknown {
  // Decimal tokens must never make a round trip through a JS number.
  return JSON.parse(page, (key: string, value: unknown, context?: { source?: string }) => {
    if (typeof value !== 'number' || !amounts.has(key)) return value;
    if (!context?.source) fail('precision');
    return context.source;
  });
}
function amount(raw: unknown) {
  if (typeof raw !== 'string' || !/^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/.test(raw)) fail('amount');
  const value = dec(raw);
  // Two factors of at most 30 significant digits fit the domain's 60 digit precision.
  if (value.sd() > 30) fail('amount');
  return value;
}
function fill(raw: unknown): Fill {
  const row = object(raw);
  if (Object.keys(row).some((k) => !['timestamp', 'effective_price', 'quantity'].includes(k)))
    fail('order');
  const timestamp = row.timestamp;
  if (
    typeof timestamp !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)
  )
    fail('order');
  const instant = parseTimestamp(timestamp, 'Z');
  if (!instant) fail('order');
  // Preserve sub-millisecond ordering for stable fill IDs. The canonical importer
  // uses millisecond timestamps, so keep the original digits in the CSV too.
  const fraction = (/\.(\d+)/.exec(timestamp)?.[1] ?? '').padEnd(9, '0');
  const utc = new Date(instant).toISOString();
  // An offset at a year boundary can produce an extended ISO year.
  if (utc.length !== 24) fail('order');
  const time = utc.slice(0, 19) + '.' + fraction + 'Z';
  const quantity = amount(row.quantity);
  const price = amount(row.effective_price);
  if (quantity.isZero() || price.isZero()) fail('amount');
  return {
    time,
    quantity: quantity.toFixed(),
    price: price.toFixed(),
    usd: quantity.mul(price).toFixed(),
  };
}
const charges = [
  'fee_charged',
  'tax_withheld_amount',
  'estimated_fee_remaining',
  'estimated_tax_withholding_amount_remaining',
];
const orderFields = new Set([
  'id',
  'symbol',
  'side',
  'state',
  'executions',
  'account_number',
  'client_order_id',
  'type',
  'average_price',
  'filled_asset_quantity',
  'created_at',
  'updated_at',
  'market_order_config',
  'limit_order_config',
  'stop_loss_order_config',
  'stop_limit_order_config',
  ...charges,
]);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function order(
  o: Record<string, unknown>,
): { current: Order; positions: number[] } | { mismatch: QuantityMismatch } {
  const { id, symbol, side, state, executions } = o;
  if (
    Object.keys(o).some((k) => !orderFields.has(k)) ||
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ||
    typeof symbol !== 'string' ||
    !/^[A-Z0-9]{1,16}-USD$/.test(symbol) ||
    isFiatTicker(symbol.slice(0, -4)) ||
    (side !== 'buy' && side !== 'sell') ||
    !Array.isArray(executions)
  )
    fail('order');
  if (state !== 'filled' && state !== 'canceled' && state !== 'failed') fail('state');
  // Never infer how to divide order-level fees or withholding between executions.
  for (const key of charges) if (Object.hasOwn(o, key) && !amount(o[key]).isZero()) fail('charges');
  if ((!executions.length && state === 'filled') || (executions.length && state === 'failed'))
    fail('state');
  const fills = executions.map(fill);
  const total = sum(fills.map((f) => dec(f.quantity)));
  const reported = amount(o.filled_asset_quantity);
  if (!total.eq(reported)) {
    return { mismatch: { count: fills.length, sum: total.lt(reported) ? 'below' : 'above' } };
  }
  // Keep input positions outside the normalized order used for duplicate comparison.
  // Two equal fills still have distinct object identities and stable sort order.
  const original = new Map(fills.map((f, i) => [f, i + 1]));
  fills.sort(
    (a, b) =>
      compare(a.time, b.time) || compare(a.price, b.price) || compare(a.quantity, b.quantity),
  );
  return {
    current: { id: id.toLowerCase(), side, state, asset: symbol.slice(0, -4), fills },
    positions: fills.map((f) => original.get(f)!),
  };
}

// Products can span 36 integer and 36 fractional places. The 4 MiB
// batch limit leaves fewer than 10^7 fills, even before parsing.
const Total = Decimal.clone({ precision: 80 });

// Explain an already rejected pair without copying any identifiers or raw values.
function describeConflict(
  first: Order,
  other: Order,
  trace: FillTrace[],
  positions: number[],
): OrderDifference {
  const fields: OrderDifference['fields'] = (['asset', 'side', 'state'] as const).filter(
    (key) => first[key] !== other[key],
  );
  if (first.fills.length !== other.fills.length) fields.push('count');
  for (let i = 0; i < Math.max(first.fills.length, other.fills.length); i++) {
    const left = first.fills[i],
      right = other.fills[i];
    const changed =
      left && right
        ? (['time', 'price', 'quantity'] as const).filter((key) => left[key] !== right[key])
        : [];
    if (!left || !right || changed.length)
      return {
        fields,
        fill: {
          sequence: i + 1,
          first: trace[i]?.source.execution ?? null,
          other: positions[i] ?? null,
          fields: changed,
        },
      };
  }
  return { fields };
}

export function robinhoodHistory(pages: string[]): RobinhoodReport | RobinhoodError {
  if (
    !pages.length ||
    pages.length > 100 ||
    pages.reduce((n, s) => n + s.length, 0) > 4 * 1024 * 1024
  )
    return { error: 'size' };
  const seen = new Map<string, { order: Order; first: Position; trace: FillTrace[] }>();
  const reviews: PageReview[] = [];
  let account: string | undefined;
  let duplicates = 0,
    paginated = false;
  for (const [index, page] of pages.entries()) {
    let row: number | undefined;
    try {
      const data = object(parse(page));
      if (
        !Array.isArray(data.results) ||
        !['next', 'previous'].every((k) => data[k] === null || typeof data[k] === 'string')
      )
        fail('page');
      paginated ||= Boolean(data.next || data.previous);
      const review: PageReview = {
        page: index + 1,
        orders: data.results.length,
        executions: 0,
        unfilled: 0,
        repeats: [],
      };
      reviews.push(review);
      for (const [i, raw] of data.results.entries()) {
        row = i + 1;
        const record = object(raw);
        const key = record.account_number;
        if (typeof key !== 'string' || !key.trim() || key !== key.trim()) fail('order');
        if (account !== undefined && account !== key) fail('mixed');
        account = key;
        const parsed = order(record);
        const at = { page: review.page, row };
        if ('mismatch' in parsed) return { error: 'amount', ...at, mismatch: parsed.mismatch };
        const { current, positions } = parsed;
        const prior = seen.get(current.id);
        if (prior) {
          if (JSON.stringify(prior.order) !== JSON.stringify(current))
            return {
              error: 'conflict',
              page: review.page,
              row,
              first: prior.first,
              difference: describeConflict(prior.order, current, prior.trace, positions),
            };
          review.repeats.push({ row, first: prior.first });
          positions.forEach((execution, i) => prior.trace[i]!.repeats.push({ ...at, execution }));
          duplicates++;
        } else {
          seen.set(current.id, {
            order: current,
            first: at,
            trace: positions.map((execution) => ({ source: { ...at, execution }, repeats: [] })),
          });
          review.executions += current.fills.length;
          if (!current.fills.length) review.unfilled++;
        }
      }
    } catch (e) {
      return {
        error: e instanceof Invalid ? e.error : 'page',
        page: index + 1,
        ...(row ? { row } : {}),
      };
    }
  }
  const rows: Execution[] = [];
  // Origins depend on file selection order. Keep them out of stable grouped rows.
  const origins: Record<string, FillTrace> = {};
  const groups = new Map<string, ExecutionGroup>();
  const lines = ['timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id'];
  let unfilled = 0,
    canceledWithFills = 0;
  for (const { order: current, trace } of [...seen.values()].sort((a, b) =>
    compare(a.order.id, b.order.id),
  )) {
    const { asset, side, id, fills, state } = current;
    if (!fills.length) {
      unfilled++;
      continue;
    }
    const key = asset + ':' + side;
    let group = groups.get(key);
    if (!group) {
      group = { asset, side, orders: 0, canceledWithFills: 0, quantity: '0', usd: '0', rows: [] };
      groups.set(key, group);
    }
    group.orders++;
    if (state === 'canceled') {
      canceledWithFills++;
      group.canceledWithFills++;
    }
    for (const [i, f] of fills.entries()) {
      const executionId = 'rh-' + id + '-' + (i + 1);
      origins[executionId] = trace[i]!;
      rows.push({
        ...f,
        asset,
        side,
        canceled: state === 'canceled',
        id: executionId,
      });
    }
  }
  // Stable sort preserves the order-ID and fill tie breakers across overlapping files.
  rows.sort((a, b) => compare(a.time, b.time));
  for (const f of rows) {
    // Group the same objects in CSV order. Structured cloning preserves
    // these references when the worker hands the report to the browser.
    const group = groups.get(f.asset + ':' + f.side)!;
    group.rows.push(f);
    group.quantity = new Total(group.quantity).plus(f.quantity).toFixed();
    group.usd = new Total(group.usd).plus(f.usd).toFixed();
    const legs =
      f.side === 'buy' ? ['USD', f.usd, f.asset, f.quantity] : [f.asset, f.quantity, 'USD', f.usd];
    // Every field has a closed grammar. Never export account numbers or pagination cursors.
    lines.push([f.time, 'trade', ...legs, f.id].join(','));
  }
  if (!rows.length) return { error: 'empty' };
  const csv = lines.join('\r\n') + '\r\n';
  if (csv.length > 4 * 1024 * 1024) return { error: 'size' };
  const totals = [...groups.values()].sort(
    (a, b) => compare(a.asset, b.asset) || compare(a.side, b.side),
  );
  return {
    csv,
    rows,
    groups: totals,
    pages: reviews,
    origins,
    orders: seen.size,
    unfilled,
    duplicates,
    canceledWithFills,
    paginated,
  };
}
