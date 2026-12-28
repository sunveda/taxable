// Saved Esplora /address/:address/txs/chain pages. No lookup or ownership inference.
type Problem =
  | 'addresses'
  | 'page'
  | 'precision'
  | 'transaction'
  | 'output'
  | 'balance'
  | 'mixed'
  | 'unrelated'
  | 'batch'
  | 'conflict'
  | 'empty';
export interface BitcoinBatch {
  id: string;
  outputs: { index: number; address: string; amount: string }[];
}
export interface BitcoinMixed {
  id: string;
  inputs: {
    index: number;
    address: string;
    amount: string;
    parentId: string;
    outputIndex: number;
  }[];
}
interface Inspection {
  inspectBatch?: boolean;
  inspectMixed?: boolean;
}
export interface BitcoinError {
  mixed?: BitcoinMixed;
  batch?: BitcoinBatch;
  error: Problem;
  page?: number;
  row?: number;
}
export interface BitcoinRow {
  id: string;
  timestamp: string;
  type: 'deposit' | 'withdrawal' | 'fee' | 'internal';
  amount: string;
  fee: string;
  recipient?: string;
}
export interface BitcoinHistory {
  rows: BitcoinRow[];
  duplicates: number;
  walletInputs: number;
  addressActivity: { address: string; inputs: number; outputs: number; net: string }[];
  missingInputs: { spendingId: string; parentId: string; outputIndex: number; amount: string }[];
  csv: string;
}
class Invalid {
  constructor(
    readonly error: Problem,
    readonly details?: BitcoinBatch | BitcoinMixed,
  ) {}
}
function fail(reason: Problem): never {
  throw new Invalid(reason);
}
function record(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || !input || Array.isArray(input)) fail('transaction');
  return input as Record<string, unknown>;
}
export function bitcoinAddress(input: unknown): string | undefined {
  if (typeof input !== 'string') return;
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(input)) return input;
  if (
    /^(?:bc1|BC1)/.test(input) &&
    (input === input.toLowerCase() || input === input.toUpperCase()) &&
    /^(?:bc1q[ac-hj-np-z02-9]{38}|bc1[qp][ac-hj-np-z02-9]{58})$/i.test(input)
  )
    return input.toLowerCase();
}
const max = 2100000000000000n;
const unit = 100000000n;
function btc(value: bigint) {
  return String(value / unit) + '.' + String(value % unit).padStart(8, '0');
}
function sats(value: unknown) {
  if (typeof value !== 'bigint' || value < 0n || value > max) fail('balance');
  return value;
}
function parse(text: string): unknown[] {
  try {
    // Read the integer token itself. A fractional number can round to a safe integer in JS.
    const txs: unknown = JSON.parse(
      text,
      (key: string, v: unknown, context?: { source?: string }) => {
        if (typeof v !== 'number' || (key !== 'value' && key !== 'fee')) return v;
        if (!context?.source) fail('precision');
        if (!/^(0|[1-9]\d{0,15})$/.test(context.source)) fail('balance');
        return BigInt(context.source);
      },
    );
    if (Array.isArray(txs) && txs.length <= 25) return txs;
  } catch (error) {
    if (error instanceof Invalid) throw error;
  }
  return fail('page');
}
function hash(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) fail('transaction');
  return value.toLowerCase();
}
function index(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= 0xffffffff)
    fail('transaction');
  return value;
}
function output(value: unknown) {
  const item = record(value);
  const amount = sats(item['value']);
  const owner = bitcoinAddress(item['scriptpubkey_address']);
  if (!owner && amount !== 0n) fail('output');
  return { owner, amount };
}
function input(value: unknown) {
  const item = record(value);
  if (item['is_coinbase'] !== false) fail('transaction');
  const prev = output(item['prevout']);
  if (!prev.owner) fail('output');
  const parent = hash(item['txid']);
  const position = index(item['vout']);
  return {
    owner: prev.owner,
    amount: prev.amount,
    parent,
    position,
    outpoint: parent + ':' + position,
  };
}
function list<T>(values: unknown, read: (v: unknown) => T): T[] {
  if (!Array.isArray(values) || !values.length) fail('transaction');
  return values.map(read);
}
function transaction(data: unknown, owned: Set<string>, options?: Inspection) {
  const item = record(data);
  const id = hash(item['txid']);
  const status = record(item['status']);
  if (status['confirmed'] !== true) fail('transaction');
  const time = index(status['block_time']);
  if (time < 1231006505) fail('transaction');
  const timestamp = new Date(time * 1000).toISOString();
  const inputs = list(item['vin'], input);
  const outputs = list(item['vout'], output);
  const fee = sats(item['fee']);
  const total = sats(inputs.reduce((n, i) => n + i.amount, 0n));
  if (!total || outputs.reduce((n, o) => n + o.amount, fee) !== total) fail('balance');

  const funded = inputs.filter((i) => owned.has(i.owner));
  if (funded.length && funded.length !== inputs.length) {
    if (options?.inspectMixed !== true) fail('mixed');
    throw new Invalid('mixed', {
      id,
      inputs: inputs.flatMap(({ owner, amount, parent, position }, index) =>
        owned.has(owner)
          ? []
          : [
              {
                index,
                address: owner,
                amount: btc(amount),
                parentId: parent,
                outputIndex: position,
              },
            ],
      ),
    });
  }
  const received = outputs
    .filter((o) => o.owner && owned.has(o.owner))
    .reduce((n, o) => n + o.amount, 0n);
  const external = outputs.filter((o) => o.amount && o.owner && !owned.has(o.owner));
  let row: BitcoinRow;
  if (!funded.length) {
    if (!received) fail('unrelated');
    row = { id, timestamp, type: 'deposit', amount: btc(received), fee: '' };
  } else {
    if (external.length > 1) {
      if (options?.inspectBatch !== true) fail('batch');
      // Keep original zero-based output positions, including gaps from owned change.
      throw new Invalid('batch', {
        id,
        outputs: outputs.flatMap(({ owner, amount }, index) =>
          owner && amount && !owned.has(owner)
            ? [{ index, address: owner, amount: btc(amount) }]
            : [],
        ),
      });
    }
    const payment = external[0];
    row = {
      id,
      timestamp,
      type: payment ? 'withdrawal' : fee ? 'fee' : 'internal',
      amount: payment ? btc(payment.amount) : '',
      fee: fee ? btc(fee) : '',
      ...(payment?.owner ? { recipient: payment.owner } : {}),
    };
  }
  const signature = JSON.stringify([timestamp, inputs, outputs, fee], (_, v: unknown) =>
    typeof v === 'bigint' ? String(v) : v,
  );
  return { row, signature, inputs, outputs };
}
function csv(rows: BitcoinRow[]) {
  const lines = [
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
  ];
  for (const row of rows) {
    if (row.type === 'internal') continue;
    const sent = row.type === 'withdrawal' ? row.amount : '';
    const received = row.type === 'deposit' ? row.amount : '';
    lines.push(
      [
        row.timestamp,
        row.type,
        sent && 'BTC',
        sent,
        received && 'BTC',
        received,
        row.fee && 'BTC',
        row.fee,
        'btc-' + row.id,
      ].join(','),
    );
  }
  return lines.length > 1 ? lines.join('\r\n') + '\r\n' : '';
}
export function bitcoinHistory(
  addresses: string,
  pages: readonly string[],
  // Address-bearing diagnostics are only for the local preview.
  options?: Inspection,
): BitcoinHistory | BitcoinError {
  const owned = new Set<string>();
  for (const token of addresses.trim().split(/\s+/)) {
    const owner = bitcoinAddress(token);
    if (!owner) return { error: 'addresses' };
    owned.add(owner);
    if (owned.size > 256) return { error: 'addresses' };
  }
  const seen = new Map<string, string>();
  const spent = new Set<string>();
  const history = new Map<string, ReturnType<typeof transaction>>();
  const rows: BitcoinRow[] = [];
  let duplicates = 0;
  for (const [p, page] of pages.entries()) {
    let row = 0;
    try {
      for (const data of parse(page)) {
        row++;
        const tx = transaction(data, owned, options);
        const previous = seen.get(tx.row.id);
        if (previous !== undefined) {
          if (tx.signature !== previous) fail('conflict');
          duplicates++;
          continue;
        }
        for (const i of tx.inputs) {
          if (spent.has(i.outpoint)) fail('conflict');
          spent.add(i.outpoint);
        }
        seen.set(tx.row.id, tx.signature);
        history.set(tx.row.id, tx);
        rows.push(tx.row);
      }
    } catch (error) {
      return {
        error: error instanceof Invalid ? error.error : 'page',
        ...(error instanceof Invalid && error.details
          ? 'inputs' in error.details
            ? { mixed: error.details }
            : { batch: error.details }
          : {}),
        page: p + 1,
        ...(row ? { row } : {}),
      };
    }
  }
  if (!rows.length) return { error: 'empty' };
  rows.sort((a, b) =>
    a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : a.id < b.id ? -1 : 1,
  );
  // Count only wallet inputs, once per outpoint, in the same order as the preview.
  const activity = new Map(
    [...owned].map((address) => [address, { inputs: 0, outputs: 0, net: 0n }]),
  );
  let walletInputs = 0;
  const missingInputs: BitcoinHistory['missingInputs'] = [];
  for (const row of rows) {
    const tx = history.get(row.id)!;
    for (const output of tx.outputs) {
      const entry = output.owner && activity.get(output.owner);
      if (entry) {
        entry.outputs++;
        entry.net += output.amount;
      }
    }
    for (const i of tx.inputs) {
      const parent = history.get(i.parent);
      const walletInput = activity.get(i.owner);
      if (walletInput) {
        walletInputs++;
        walletInput.inputs++;
        walletInput.net -= i.amount;
      }
      if (!parent) {
        if (walletInput)
          missingInputs.push({
            spendingId: row.id,
            parentId: i.parent,
            outputIndex: i.position,
            amount: btc(i.amount),
          });
        continue;
      }
      const original = parent.outputs[i.position];
      if (parent === tx || !original || original.owner !== i.owner || original.amount !== i.amount)
        return { error: 'conflict' };
    }
  }
  // Net movement across these pages can be negative even for a valid wallet.
  const addressActivity = Array.from(activity, ([address, { inputs, outputs, net }]) => ({
    address,
    inputs,
    outputs,
    net: net < 0n ? '-' + btc(-net) : btc(net),
  }));
  return { rows, duplicates, csv: csv(rows), walletInputs, missingInputs, addressActivity };
}
