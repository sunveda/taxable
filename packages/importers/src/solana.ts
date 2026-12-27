import { base58 } from '@scure/base';

export const solanaSource = {
  status: 'unverified',
  sources: [
    'https://solana.com/docs/rpc/http/gettransaction',
    'https://solana.com/docs/rpc/json-structures',
    'https://github.com/solana-program/system/blob/main/clients/js/src/generated/instructions/transferSol.ts',
  ],
} as const;

type Problem =
  'address' | 'precision' | 'network' | 'record' | 'balances' | 'unrelated' | 'conflict' | 'json';
type Reason = 'version' | 'failed' | 'activity';
export type SolanaError = { error: Problem; page?: number; row?: number };
export type SolanaEntry = {
  signature: string;
  timestamp: string;
  slot: string;
  page: number;
  row: number;
  type: 'deposit' | 'withdrawal' | 'unknown';
  amount: string;
  fee: string;
  delta: string;
  reason?: Reason;
};
export type SolanaHistory = {
  entries: SolanaEntry[];
  duplicates: number;
  excluded: number;
  csv: string;
  review: string;
};

const system = '1'.repeat(32);
class Invalid {
  constructor(readonly code: Problem) {}
}
function check(ok: unknown, code: Problem = 'record'): asserts ok {
  if (!ok) throw new Invalid(code);
}
function object(value: unknown) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function uint(value: unknown) {
  check(typeof value === 'bigint' && value >= 0n && value < 1n << 64n);
  return value;
}
function bytes(value: unknown, size: number) {
  check(
    typeof value === 'string' && value.length >= size && value.length <= Math.ceil(size * 1.37),
  );
  const data = base58.decode(value);
  check(data.length === size);
  return data;
}
function address(value: unknown) {
  bytes(value, 32);
  return value as string;
}
function sol(value: bigint): string {
  if (value < 0n) return '-' + sol(-value);
  const digits = String(value).padStart(10, '0');
  return digits.slice(0, -9) + '.' + digits.slice(-9);
}
function read(text: string): unknown[] {
  // Even a normal balance can exceed MAX_SAFE_INTEGER. Recover its original
  // decimal token or fail closed. Never convert a rounded number to bigint.
  const value: unknown = JSON.parse(
    text,
    (_k: string, v: unknown, context?: { source?: string }) => {
      if (typeof v !== 'number') return v;
      check(context?.source, 'precision');
      return /^(0|[1-9][0-9]{0,19})$/.test(context.source) ? BigInt(context.source) : v;
    },
  );
  return Array.isArray(value) ? value : [value];
}
function network(data: Record<string, unknown>) {
  if ('confirmationStatus' in data) check(data.confirmationStatus === 'finalized', 'network');
  for (const key of ['network', 'cluster', 'chain', 'chainId']) {
    if (key in data) check(data[key] === 'mainnet-beta' || data[key] === 'mainnet', 'network');
  }
}
function empty(a: unknown) {
  return Array.isArray(a) && a.length === 0;
}
function keys(value: unknown) {
  check(Array.isArray(value) && value.length <= 256);
  return value.map(address);
}
function decode(item: unknown, owner: string, page: number, row: number) {
  const envelope = object(item);
  network(envelope);
  check(envelope.jsonrpc === '2.0' && !('error' in envelope));
  const result = object(envelope.result);
  network(result);
  const slot = uint(result.slot),
    time = uint(result.blockTime);
  check(slot > 0n && time > 0n && time <= 253402300799n);
  const index = result.transactionIndex === undefined ? undefined : uint(result.transactionIndex);
  const tx = object(result.transaction),
    message = object(tx.message),
    meta = object(result.meta);
  for (const part of [tx, message, meta]) network(part);
  const header = object(message.header),
    signatures = tx.signatures;
  const accounts = keys(message.accountKeys);
  check(
    Array.isArray(signatures) &&
      signatures.length > 0 &&
      signatures.length <= accounts.length &&
      BigInt(signatures.length) === header.numRequiredSignatures,
  );
  for (const s of signatures) check(bytes(s, 64).some((b) => b !== 0));
  address(message.recentBlockhash);
  const loaded =
    meta.loadedAddresses === undefined
      ? { readonly: [], writable: [] }
      : object(meta.loadedAddresses);
  const all = [...accounts, ...keys(loaded.writable), ...keys(loaded.readonly)];
  check(all.length <= 256 && new Set(all).size === all.length);
  const wallet = all.indexOf(owner);
  check(wallet >= 0, 'unrelated');
  const balances = (values: unknown) => {
    check(Array.isArray(values) && values.length === all.length, 'balances');
    return values.map(uint);
  };
  const before = balances(meta.preBalances),
    after = balances(meta.postBalances),
    fee = uint(meta.fee);
  const delta = after[wallet]! - before[wallet]!;
  const signature = signatures[0] as string;
  const entry: SolanaEntry = {
    page,
    row,
    signature,
    slot: String(slot),
    timestamp: new Date(Number(time) * 1000).toISOString(),
    type: 'unknown',
    delta: sol(delta),
    amount: '',
    fee: '',
  };
  const instructions = message.instructions;
  check(Array.isArray(instructions) && 'err' in meta);
  if (meta.err !== null) entry.reason = 'failed';
  else if (result.version !== 'legacy') entry.reason = 'version';
  else {
    const ix = instructions.length === 1 ? object(instructions[0]) : undefined;
    const status = meta.status === undefined ? undefined : object(meta.status);
    if (status) check(status.Ok === null && Object.keys(status).length === 1);
    if (
      !ix ||
      'parsed' in ix ||
      !Array.isArray(ix.accounts) ||
      ix.accounts.length !== 2 ||
      ix.accounts[0] !== 0n ||
      ix.accounts[1] !== 1n ||
      ix.programIdIndex !== 2n ||
      (ix.stackHeight !== undefined && ix.stackHeight !== 1n) ||
      all.length !== 3 ||
      accounts.length !== 3 ||
      accounts[2] !== system ||
      header.numRequiredSignatures !== 1n ||
      header.numReadonlySignedAccounts !== 0n ||
      header.numReadonlyUnsignedAccounts !== 1n ||
      !empty(meta.innerInstructions) ||
      !empty(meta.preTokenBalances) ||
      !empty(meta.postTokenBalances) ||
      !empty(meta.rewards) ||
      ('addressTableLookups' in message && !empty(message.addressTableLookups)) ||
      'returnData' in meta ||
      !fee ||
      typeof ix.data !== 'string' ||
      ix.data.length < 12 ||
      ix.data.length > 17
    )
      entry.reason = 'activity';
    else {
      const data = bytes(ix.data, 12);
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const value = view.getBigUint64(4, true);
      if (view.getUint32(0, true) !== 2 || !value) entry.reason = 'activity';
      else {
        check(
          before[0]! - after[0]! === value + fee &&
            after[1]! - before[1]! === value &&
            before[2] === after[2],
          'balances',
        );
        entry.type = wallet === 0 ? 'withdrawal' : 'deposit';
        entry.amount = sol(value);
        if (wallet === 0) entry.fee = sol(fee);
      }
    }
  }
  // Compare the entire provider result, including non-exported activity, but
  // allow different JSON-RPC envelope IDs on repeated downloads.
  const fingerprint = JSON.stringify(result, (_k, v: unknown) =>
    typeof v === 'bigint' ? 'u' + v : typeof v === 'string' ? 's' + v : v,
  );
  return { entry, slot, index, fingerprint };
}

export function solanaHistory(
  owner: string,
  files: readonly string[],
): SolanaHistory | SolanaError {
  const wallet = owner.trim();
  try {
    address(wallet);
    check(wallet !== system);
  } catch {
    return { error: 'address' };
  }
  const seen = new Map<string, ReturnType<typeof decode>>();
  const slots = new Map<bigint, string>(),
    positions = new Set<string>();
  let duplicates = 0;
  for (const [i, text] of files.entries()) {
    let row = 0;
    try {
      const items = read(text);
      check(items.length);
      for (const item of items) {
        const data = decode(item, wallet, i + 1, ++row);
        const { entry, slot, index } = data;
        const previous = seen.get(entry.signature);
        if (previous) {
          check(previous.fingerprint === data.fingerprint, 'conflict');
          duplicates++;
          continue;
        }
        check(!slots.has(slot) || slots.get(slot) === entry.timestamp, 'conflict');
        slots.set(slot, entry.timestamp);
        if (index !== undefined) {
          const pos = slot + ':' + index;
          check(!positions.has(pos), 'conflict');
          positions.add(pos);
        }
        seen.set(entry.signature, data);
      }
    } catch (e) {
      return {
        error: e instanceof Invalid ? e.code : row ? 'record' : 'json',
        page: i + 1,
        ...(row ? { row } : {}),
      };
    }
  }
  if (!seen.size) return { error: 'record' };
  const entries = [...seen.values()]
    .sort((a, b) => {
      if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
      if (a.index === undefined && b.index === undefined) return 0;
      if (a.index === undefined) return 1;
      return b.index === undefined || a.index < b.index ? -1 : 1;
    })
    .map((x) => x.entry);
  const csv = [
    'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
  ];
  const review = ['file_number,response_number,slot,timestamp,signature,reason,wallet_delta_sol'];
  for (const e of entries) {
    if (e.reason) {
      review.push([e.page, e.row, e.slot, e.timestamp, e.signature, e.reason, e.delta].join(','));
      continue;
    }
    const sent = e.type === 'withdrawal' ? e.amount : '',
      received = e.type === 'deposit' ? e.amount : '';
    csv.push(
      [
        e.timestamp,
        e.type,
        sent && 'SOL',
        sent,
        received && 'SOL',
        received,
        e.fee && 'SOL',
        e.fee,
        'sol-mainnet-' + e.signature,
      ].join(','),
    );
  }
  const render = (lines: string[]) => (lines.length > 1 ? lines.join('\r\n') + '\r\n' : '');
  return {
    entries,
    duplicates,
    excluded: review.length - 1,
    csv: render(csv),
    review: render(review),
  };
}
