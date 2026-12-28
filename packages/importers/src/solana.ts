import { base58 } from '@scure/base';

export const solanaSource = {
  status: 'unverified',
  sources: [
    'https://solana.com/docs/rpc/http/gettransaction',
    'https://solana.com/docs/core/transactions/transaction-structure',
    'https://solana.com/docs/rpc/json-structures',
    'https://solana.com/docs/core/transactions/versioned-transactions',
    'https://solana.com/docs/rpc/http/getsignaturesforaddress',
    'https://github.com/solana-program/system/blob/main/clients/js/src/generated/instructions/transferSol.ts',
  ],
} as const;

type Problem =
  | 'address'
  | 'precision'
  | 'network'
  | 'record'
  | 'balances'
  | 'unrelated'
  | 'conflict'
  | 'json'
  | 'index'
  | 'outside';
type Reason = 'version' | 'failed' | 'activity';
export type SolanaError = { error: Problem; page?: number; row?: number };
type TokenBalance = {
  account: string;
  mint: string;
  program: string;
  decimals: number;
  beforeRaw?: string;
  afterRaw?: string;
  deltaRaw?: string;
};
export type SolanaEntry = {
  tokenBalances?: { accounts: TokenBalance[]; incomplete: boolean };
  signature: string;
  timestamp: string;
  slot: string;
  page: number;
  row: number;
  type: 'deposit' | 'withdrawal' | 'unknown';
  amount: string;
  fee: string;
  failedFeeSol?: string;
  delta: string;
  reason?: Reason;
};
type BalancePoint = Pick<SolanaEntry, 'page' | 'row' | 'slot'> & { balance: string };
export type SolanaHistory = {
  balanceDifferences: { after: BalancePoint; before: BalancePoint; difference: string }[];
  entries: SolanaEntry[];
  coverage?: { total: number; duplicates: number; missing: { signature: string; id: number }[] };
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
function response(item: unknown, owner: string) {
  const envelope = object(item);
  network(envelope);
  if ('address' in envelope) check(envelope.address === owner, 'unrelated');
  check(envelope.jsonrpc === '2.0' && !('error' in envelope));
  return envelope.result;
}
function timestamp(value: unknown) {
  const time = uint(value);
  check(time > 0n && time <= 253402300799n);
  return new Date(Number(time) * 1000).toISOString();
}

function signatureInfo(item: unknown, owner: string) {
  const info = object(item);
  network(info);
  check(info.confirmationStatus === 'finalized', 'index');
  if ('address' in info) check(info.address === owner, 'unrelated');
  check(
    bytes(info.signature, 64).some((b) => b !== 0),
    'index',
  );
  const slot = uint(info.slot);
  check(slot > 0n, 'index');
  const failed = info.err !== null;
  if (failed)
    check(
      (typeof info.err === 'string' && info.err.length > 0) ||
        (info.err &&
          typeof info.err === 'object' &&
          !Array.isArray(info.err) &&
          Object.keys(info.err).length),
      'index',
    );
  return {
    signature: info.signature as string,
    slot,
    failed,
    time: info.blockTime === null ? null : timestamp(info.blockTime),
  };
}

// Review evidence only. A missing side can mean an account was created,
// closed, or reassigned. Never infer zero or use the rounded UI amount.
function tokenBalances(meta: Record<string, unknown>, all: string[], owner: string) {
  if (empty(meta.preTokenBalances) && empty(meta.postTokenBalances)) return;
  const accounts = new Map<string, TokenBalance>();
  let incomplete = false;
  try {
    for (const [field, rows] of [
      ['beforeRaw', meta.preTokenBalances],
      ['afterRaw', meta.postTokenBalances],
    ] as const) {
      check(Array.isArray(rows) && rows.length <= all.length);
      const used = new Set<string>();
      for (const item of rows) {
        const row = object(item);
        const account = all[Number(uint(row.accountIndex))];
        check(account && !used.has(account));
        used.add(account);
        if (row.owner === undefined) {
          incomplete = true;
          continue;
        }
        if (address(row.owner) !== owner) continue;
        const mint = address(row.mint);
        const program = address(row.programId);
        const amount = object(row.uiTokenAmount);
        const raw = amount.amount;
        check(typeof raw === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(raw));
        uint(BigInt(raw));
        const decimals = Number(uint(amount.decimals));
        check(decimals <= 255);
        const pair: TokenBalance = accounts.get(account) ?? { account, mint, program, decimals };
        check(pair.mint === mint && pair.program === program && pair.decimals === decimals);
        pair[field] = raw;
        accounts.set(account, pair);
      }
    }
  } catch {
    // Ambiguous metadata cannot contaminate a separate, supported SOL transfer.
    return { accounts: [], incomplete: true };
  }
  for (const pair of accounts.values()) {
    if (pair.beforeRaw === undefined || pair.afterRaw === undefined) incomplete = true;
    else pair.deltaRaw = String(BigInt(pair.afterRaw) - BigInt(pair.beforeRaw));
  }
  if (accounts.size || incomplete) return { accounts: [...accounts.values()], incomplete };
}

// In a three-account v0 payment the payer and System Program are static.
// Only the writable recipient may follow them as a resolved lookup address.
function transferLayout(
  version: unknown,
  lookups: unknown,
  accounts: string[],
  loaded: Record<string, unknown>,
) {
  if (
    accounts.length === 3 &&
    accounts[2] === system &&
    (empty(lookups) || (version === 'legacy' && lookups === undefined))
  )
    return { recipient: 1, program: 2 };
  if (
    version !== 0n ||
    accounts.length !== 2 ||
    accounts[1] !== system ||
    !Array.isArray(lookups) ||
    lookups.length !== 1 ||
    !Array.isArray(loaded.writable) ||
    loaded.writable.length !== 1 ||
    !empty(loaded.readonly)
  )
    return;
  const lookup = object(lookups[0]);
  const indexes = lookup.writableIndexes;
  if (
    !Array.isArray(indexes) ||
    indexes.length !== 1 ||
    !empty(lookup.readonlyIndexes) ||
    typeof indexes[0] !== 'bigint' ||
    indexes[0] < 0n ||
    indexes[0] > 255n ||
    typeof lookup.accountKey !== 'string' ||
    !validSolanaAddress(lookup.accountKey)
  )
    return;
  return { recipient: 2, program: 1 };
}

function failedInstruction(meta: Record<string, unknown>) {
  const err = meta.err;
  if (
    !err ||
    typeof err !== 'object' ||
    Object.keys(err).length !== 1 ||
    !('InstructionError' in err)
  )
    return false;
  const failure = err.InstructionError;
  if (!Array.isArray(failure) || failure.length !== 2 || failure[0] !== 0n) return false;
  const detail: unknown = failure[1];
  if (typeof detail === 'string') {
    if (!detail.trim()) return false;
  } else if (
    !detail ||
    typeof detail !== 'object' ||
    Object.keys(detail).length !== 1 ||
    !('Custom' in detail) ||
    typeof detail.Custom !== 'bigint' ||
    detail.Custom < 0n ||
    detail.Custom > 4294967295n
  )
    return false;
  // The deprecated status field is optional, but it cannot contradict err.
  if (meta.status === undefined) return true;
  const status = meta.status;
  return (
    !!status &&
    typeof status === 'object' &&
    Object.keys(status).length === 1 &&
    'Err' in status &&
    fingerprint(status.Err) === fingerprint(err)
  );
}

function fingerprint(value: unknown) {
  return JSON.stringify(value, (_k, v: unknown) =>
    typeof v === 'bigint' ? 'u' + v : typeof v === 'string' ? 's' + v : v,
  );
}

function decode(result: Record<string, unknown>, owner: string, page: number, row: number) {
  network(result);
  const slot = uint(result.slot);
  check(slot > 0n);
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
    timestamp: timestamp(result.blockTime),
    type: 'unknown',
    delta: sol(delta),
    amount: '',
    fee: '',
  };
  const instructions = message.instructions;
  check(Array.isArray(instructions) && 'err' in meta);
  const supported =
    result.version === 'legacy' ||
    (result.version === 0n &&
      Array.isArray(message.addressTableLookups) &&
      meta.loadedAddresses !== undefined);
  // Apply the same program, account and instruction checks to both outcomes.
  const transfer = () => {
    const layout = transferLayout(result.version, message.addressTableLookups, accounts, loaded);
    const ix = instructions.length === 1 ? object(instructions[0]) : undefined;
    if (
      !layout ||
      !ix ||
      'parsed' in ix ||
      !Array.isArray(ix.accounts) ||
      ix.accounts.length !== 2 ||
      ix.accounts[0] !== 0n ||
      ix.accounts[1] !== BigInt(layout.recipient) ||
      ix.programIdIndex !== BigInt(layout.program) ||
      (ix.stackHeight !== undefined && ix.stackHeight !== 1n) ||
      all.length !== 3 ||
      header.numRequiredSignatures !== 1n ||
      header.numReadonlySignedAccounts !== 0n ||
      header.numReadonlyUnsignedAccounts !== 1n ||
      !empty(meta.innerInstructions) ||
      !empty(meta.preTokenBalances) ||
      !empty(meta.postTokenBalances) ||
      !empty(meta.rewards) ||
      'returnData' in meta ||
      !fee ||
      typeof ix.data !== 'string' ||
      ix.data.length < 12 ||
      ix.data.length > 17
    )
      return;
    const data = bytes(ix.data, 12);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const value = view.getBigUint64(4, true);
    if (view.getUint32(0, true) === 2 && value) return { ...layout, value };
  };
  if (meta.err !== null) {
    entry.reason = 'failed';
    // Failed instructions stay in review. A fee is a separate opt-in only
    // when it accounts for the entire wallet debit and no other balance moved.
    if (
      supported &&
      wallet === 0 &&
      delta === -fee &&
      fee > 0n &&
      before.every((amount, i) => i === 0 || amount === after[i]) &&
      failedInstruction(meta)
    ) {
      try {
        if (transfer()) entry.failedFeeSol = sol(fee);
      } catch {
        // An unrecognized failed instruction is still useful review evidence.
      }
    }
  } else if (!supported) entry.reason = 'version';
  else {
    const status = meta.status === undefined ? undefined : object(meta.status);
    if (status) check(status.Ok === null && Object.keys(status).length === 1);
    const layout = transfer();
    if (!layout) entry.reason = 'activity';
    else {
      const { value } = layout;
      check(
        before[0]! - after[0]! === value + fee &&
          after[layout.recipient]! - before[layout.recipient]! === value &&
          before[layout.program] === after[layout.program],
        'balances',
      );
      entry.type = wallet === 0 ? 'withdrawal' : 'deposit';
      entry.amount = sol(value);
      if (wallet === 0) entry.fee = sol(fee);
    }
  }
  if (entry.reason && meta.err === null && (result.version === 'legacy' || result.version === 0n)) {
    const evidence = tokenBalances(meta, all, owner);
    if (evidence) entry.tokenBalances = evidence;
  }
  // Compare the entire provider result, including non-exported activity, but
  // allow different JSON-RPC envelope IDs on repeated downloads.
  return {
    entry,
    slot,
    index,
    fingerprint: fingerprint(result),
    opening: before[wallet]!,
    closing: after[wallet]!,
  };
}

// Input order is a display fallback, never evidence of which balance came first.
function compareBalances(rows: ReturnType<typeof decode>[]) {
  const differences: SolanaHistory['balanceDifferences'] = [];
  const unordered = new Set<bigint>();
  for (const [i, row] of rows.entries()) {
    if (
      row.index === undefined &&
      (rows[i - 1]?.slot === row.slot || rows[i + 1]?.slot === row.slot)
    )
      unordered.add(row.slot);
  }
  const point = ({ page, row, slot }: SolanaEntry, amount: bigint) => ({
    page,
    row,
    slot,
    balance: sol(amount),
  });
  for (const [i, next] of rows.entries()) {
    const prior = rows[i - 1];
    if (!prior || unordered.has(prior.slot) || unordered.has(next.slot)) continue;
    const difference = next.opening - prior.closing;
    if (difference !== 0n) {
      differences.push({
        after: point(prior.entry, prior.closing),
        before: point(next.entry, next.opening),
        difference: sol(difference),
      });
    }
  }
  return differences;
}

export function validSolanaAddress(value: string) {
  try {
    return address(value) !== system;
  } catch {
    return false;
  }
}

const header =
  'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id';

export function selectedSolanaFees(history: SolanaHistory, selected: ReadonlySet<string>) {
  const rows = [header];
  let total = 0n;
  if (!history.coverage?.missing.length) {
    for (const entry of history.entries) {
      if (!entry.failedFeeSol || entry.reason !== 'failed' || !selected.has(entry.signature))
        continue;
      total += BigInt(entry.failedFeeSol.replace('.', ''));
      rows.push(
        [
          entry.timestamp,
          'fee',
          '',
          '',
          '',
          '',
          'SOL',
          entry.failedFeeSol,
          'sol-mainnet-' + entry.signature,
        ].join(','),
      );
    }
  }
  return {
    count: rows.length - 1,
    totalSol: sol(total),
    csv: rows.length > 1 ? rows.join('\r\n') + '\r\n' : '',
  };
}

export function solanaHistory(
  owner: string,
  files: readonly string[],
): SolanaHistory | SolanaError {
  const wallet = owner.trim();
  if (!validSolanaAddress(wallet)) return { error: 'address' };
  const seen = new Map<string, ReturnType<typeof decode>>();
  const slots = new Map<bigint, string>(),
    positions = new Set<string>();
  const expected = new Map<string, ReturnType<typeof signatureInfo>>();
  let indexDuplicates = 0;
  function rememberTime(slot: bigint, time: string | null) {
    if (time === null) return;
    check(!slots.has(slot) || slots.get(slot) === time, 'conflict');
    slots.set(slot, time);
  }
  let duplicates = 0;
  for (const [i, text] of files.entries()) {
    let row = 0;
    try {
      const items = read(text);
      check(items.length);
      for (const item of items) {
        row++;
        const result = response(item, wallet);
        if (Array.isArray(result)) {
          // The saved page has no intrinsic proof of the requested address.
          // Never convert a listing to an event without its transaction.
          check(result.length > 0 && result.length <= 1000, 'index');
          let last: bigint | undefined;
          for (const record of result) {
            const info = signatureInfo(record, wallet);
            check(last === undefined || info.slot <= last, 'index');
            last = info.slot;
            rememberTime(info.slot, info.time);
            const prior = expected.get(info.signature);
            if (prior) {
              check(prior.slot === info.slot && prior.failed === info.failed, 'conflict');
              indexDuplicates++;
            } else expected.set(info.signature, info);
          }
          continue;
        }
        const data = decode(object(result), wallet, i + 1, row);
        const { entry, slot, index } = data;
        const previous = seen.get(entry.signature);
        if (previous) {
          check(previous.fingerprint === data.fingerprint, 'conflict');
          duplicates++;
          continue;
        }
        rememberTime(slot, entry.timestamp);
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
  if (!seen.size && !expected.size) return { error: 'record' };
  if (expected.size) {
    for (const { entry, slot } of seen.values()) {
      const info = expected.get(entry.signature);
      const { page, row } = entry;
      if (!info) return { error: 'outside', page, row };
      if (info.slot !== slot || info.failed !== (entry.reason === 'failed'))
        return { error: 'conflict', page, row };
    }
  }
  // Stable ordinals come from all listed signatures in file order, so adding
  // replies never shifts a remaining request's ID.
  const missing = [...expected.keys()].flatMap((signature, i) =>
    seen.has(signature) ? [] : [{ signature, id: i + 1 }],
  );

  const ordered = [...seen.values()].sort((a, b) => {
    if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
    if (a.index === undefined && b.index === undefined) return 0;
    if (a.index === undefined) return 1;
    return b.index === undefined || a.index < b.index ? -1 : 1;
  });
  const entries = ordered.map((x) => x.entry);
  if (missing.length) for (const entry of entries) delete entry.failedFeeSol;
  const csv = [header];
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
    balanceDifferences: missing.length ? [] : compareBalances(ordered),
    duplicates,
    excluded: review.length - 1,
    ...(expected.size
      ? { coverage: { total: expected.size, duplicates: indexDuplicates, missing } }
      : {}),
    csv: missing.length ? '' : render(csv),
    review: render(review),
  };
}
