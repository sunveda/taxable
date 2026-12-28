import { compareReceipt, type ReceiptEvidence } from './ether-receipts';

// Experimental. Public schema and synthetic fixtures only.
// https://docs.etherscan.io/api-reference/endpoint/txlist
export const etherSource = {
  status: 'unverified',
  sources: [
    'https://docs.etherscan.io/api-reference/endpoint/txlist',
    'https://ethereum.org/developers/docs/apis/json-rpc/#eth_gettransactionreceipt',
    'https://eips.ethereum.org/EIPS/eip-20',
    'https://ethereum.org/developers/docs/gas/',
  ],
} as const;
export type EtherError = {
  error:
    | 'receipt'
    | 'address'
    | 'json'
    | 'provider'
    | 'chain'
    | 'record'
    | 'unrelated'
    | 'conflict'
    | 'empty'
    | 'unconfirmed';
  page?: number;
  row?: number;
};
type Reason = 'failed' | 'interaction' | 'zero' | 'burn' | 'missingReceipt' | 'receiptActivity';
export interface EtherEntry {
  page: number;
  row: number;
  timestamp: string;
  hash: string;
  type: 'deposit' | 'withdrawal' | 'fee' | 'unknown';
  amount: string;
  fee: string;
  counterparty: string;
  reason?: Reason;
  receipt?: ReceiptEvidence;
  /** Fewest distinct other recipients per sender for each token credited in this receipt. */
  otherRecipients?: Record<string, number>;
  /** Separate opt-in export only. A failed transaction remains a review entry. */
  failedFeeEth?: string;
}
type NoncePosition = { page: number; row: number; nonce: string };
export interface EtherHistory {
  nonceGaps: { after: NoncePosition; before: NoncePosition; skipped: string }[];
  entries: EtherEntry[];
  duplicates: number;
  receiptCount: number;
  excluded: number;
  csv: string;
  review: string;
}
class Invalid {
  constructor(readonly code: EtherError['error']) {}
}
function reject(code: EtherError['error']): never {
  throw new Invalid(code);
}
function record(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject('record');
  return input as Record<string, unknown>;
}
const zero = '0x' + '0'.repeat(40);
function address(value: unknown) {
  return typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}
function hash(value: unknown) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{64}$/i.test(value)) reject('record');
  return value.toLowerCase();
}
const largest = (1n << 256n) - 1n;
function integer(value: unknown, max = largest) {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,77})$/.test(value)) reject('record');
  const n = BigInt(value);
  if (n > max) reject('record');
  return n;
}
function ether(wei: bigint) {
  const digits = String(wei).padStart(19, '0');
  return digits.slice(0, -18) + '.' + digits.slice(-18);
}
function network(obj: Record<string, unknown>) {
  // txlist does not guarantee a chain identifier. Reject explicit mismatches.
  for (const name of ['chainId', 'chainid', 'chain_id']) {
    if (name in obj && obj[name] !== '1' && obj[name] !== '0x1' && obj[name] !== 1) reject('chain');
  }
  if (['l1Fee', 'l1GasUsed', 'l1GasPrice', 'l1FeeScalar'].some((k) => k in obj)) reject('chain');
}
function pageRows(text: string): { receipts: boolean; rows: unknown[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reject('json');
  }
  if (Array.isArray(parsed)) {
    if (!parsed.length) reject('receipt');
    return { receipts: true, rows: parsed };
  }
  const p = record(parsed);
  if ('jsonrpc' in p) return { receipts: true, rows: [p] };
  network(p);
  if (
    p['status'] === '0' &&
    p['message'] === 'No transactions found' &&
    Array.isArray(p['result']) &&
    !p['result'].length
  )
    return { receipts: false, rows: [] };
  if (p['status'] !== '1' || p['message'] !== 'OK' || !Array.isArray(p['result']))
    reject('provider');
  return { receipts: false, rows: p['result'] };
}
function transactionType(value: unknown) {
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127)
    return value;
  if (
    typeof value === 'string' &&
    /^(?:0x(?:0|[1-9a-f][0-9a-f]?)|0|[1-9][0-9]{0,2})$/i.test(value) &&
    Number(value) <= 127
  )
    return Number(value);
  return reject('record');
}
function transaction(input: unknown, wallet: string, page: number, row: number) {
  const tx = record(input);
  network(tx);
  const id = hash(tx['hash']),
    blockHash = hash(tx['blockHash']);
  const block = integer(tx['blockNumber']),
    index = integer(tx['transactionIndex']);
  const seconds = integer(tx['timeStamp'], 253402300799n);
  if (!block || !seconds || !integer(tx['confirmations'])) reject('unconfirmed');
  const timestamp = new Date(Number(seconds) * 1000).toISOString();
  const from = address(tx['from']);
  const to = tx['to'] === '' ? '' : address(tx['to']);
  if (!from || from === zero || to === undefined) reject('record');
  const sent = wallet === from;
  if (!sent && wallet !== to) reject('unrelated');
  const value = integer(tx['value']),
    gas = integer(tx['gas']),
    used = integer(tx['gasUsed']),
    price = integer(tx['gasPrice']);
  const nonce = integer(tx['nonce']);
  if (used < 21000n || used > gas || used * price > largest) reject('record');
  const data = tx['input'];
  if (typeof data !== 'string' || !/^0x(?:[0-9a-f]{2})*$/i.test(data)) reject('record');
  const failed = tx['isError'] === '1' && tx['txreceipt_status'] === '0';
  if (!failed && !(tx['isError'] === '0' && tx['txreceipt_status'] === '1')) reject('record');
  const txType = transactionType(tx['type']);
  // A failed call may have input and use more than the simple transfer gas.
  // Do not treat a partial fee or creation result as a complete execution charge.
  const feeCandidate =
    failed &&
    sent &&
    price > 0n &&
    !tx['contractAddress'] &&
    !(
      'blobGasUsed' in tx ||
      'blobGasPrice' in tx ||
      'maxFeePerBlobGas' in tx ||
      'blobVersionedHashes' in tx
    );
  const interaction =
    !to ||
    data !== '0x' ||
    used !== 21000n ||
    !!tx['contractAddress'] ||
    !!tx['functionName'] ||
    (!!tx['methodId'] && tx['methodId'] !== '0x') ||
    (txType !== undefined && txType > 2) ||
    'blobGasUsed' in tx ||
    'blobGasPrice' in tx;
  let reason: Reason | undefined;
  if (failed) reason = 'failed';
  else if (interaction) reason = 'interaction';
  else if (to === zero) reason = 'burn';
  else if (!value || !price) reason = 'zero';
  const type = reason ? 'unknown' : !sent ? 'deposit' : from === to ? 'fee' : 'withdrawal';
  const entry: EtherEntry = {
    page,
    row,
    hash: id,
    timestamp,
    type,
    counterparty: sent ? to : from,
    amount: type === 'deposit' || type === 'withdrawal' ? ether(value) : '',
    fee: type === 'fee' || type === 'withdrawal' ? ether(used * price) : '',
    ...(reason ? { reason } : {}),
  };
  // Confirmation counts increase between downloads. Never ignore changed movement or block data.
  const signature = JSON.stringify([
    blockHash,
    String(block),
    String(index),
    timestamp,
    from,
    to,
    String(nonce),
    String(value),
    String(gas),
    String(used),
    String(price),
    data,
    txType,
    failed,
    feeCandidate,
    reason,
  ]);
  return {
    block,
    index,
    blockHash,
    from,
    to,
    failed,
    feeCandidate,
    used,
    price,
    entry,
    txType,
    signature,
    nonce,
    senderNonce: from + ':' + nonce,
  };
}

function withhold(entry: EtherEntry, reason: Reason) {
  entry.type = 'unknown';
  entry.reason = reason;
  entry.fee = '';
  entry.amount = '';
}

const header =
  'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id';

/** Use the deduplicated history order, never selection order. Do not emit the attempted transfer. */
export function selectedFailedFees(entries: readonly EtherEntry[], selected: ReadonlySet<string>) {
  const rows = [header];
  let wei = 0n;
  for (const entry of entries) {
    if (
      !entry.failedFeeEth ||
      !selected.has(entry.hash) ||
      entry.reason !== 'failed' ||
      entry.receipt?.payer !== 'wallet'
    )
      continue;
    const amount = BigInt(entry.receipt.executionFeeWei);
    wei += amount;
    rows.push(
      [entry.timestamp, 'fee', '', '', '', '', 'ETH', ether(amount), 'eth-1-' + entry.hash].join(
        ',',
      ),
    );
  }
  return {
    count: rows.length - 1,
    totalEth: ether(wei),
    csv: rows.length > 1 ? rows.join('\r\n') + '\r\n' : '',
  };
}

export function etherHistory(owner: string, pages: readonly string[]): EtherHistory | EtherError {
  const wallet = address(owner.trim());
  if (!wallet || wallet === zero) return { error: 'address' };
  const seen = new Map<string, ReturnType<typeof transaction>>();
  const positions = new Set<string>(),
    nonces = new Set<string>();
  const blocks = new Map<bigint, string>();
  const heights = new Map<string, bigint>();
  const receipts: { page: number; row: number; item: unknown }[] = [];
  let duplicates = 0;
  for (const [i, text] of pages.entries()) {
    let row = 0;
    try {
      const page = pageRows(text);
      for (const item of page.rows) {
        if (page.receipts) {
          receipts.push({ page: i + 1, row: ++row, item });
          continue;
        }
        const tx = transaction(item, wallet, i + 1, ++row);
        const old = seen.get(tx.entry.hash);
        if (old) {
          if (old.signature !== tx.signature) reject('conflict');
          duplicates++;
          continue;
        }
        const position = tx.block + ':' + tx.index;
        const blockIdentity = tx.blockHash + ':' + tx.entry.timestamp;
        if (
          (heights.has(tx.blockHash) && heights.get(tx.blockHash) !== tx.block) ||
          (blocks.has(tx.block) && blocks.get(tx.block) !== blockIdentity) ||
          positions.has(position) ||
          nonces.has(tx.senderNonce)
        )
          reject('conflict');
        seen.set(tx.entry.hash, tx);
        positions.add(position);
        blocks.set(tx.block, blockIdentity);
        heights.set(tx.blockHash, tx.block);
        nonces.add(tx.senderNonce);
      }
    } catch (error) {
      return {
        error: error instanceof Invalid ? error.code : 'json',
        page: i + 1,
        ...(row ? { row } : {}),
      };
    }
  }
  // Match by transaction identity, never by file order or the RPC request ID.
  // With receipts selected only matched, uncomplicated payments may be exported.
  const occupied = new Set<string>();
  for (const { page, row, item } of receipts) {
    try {
      const envelope = record(item);
      network(envelope);
      if (envelope.jsonrpc !== '2.0' || 'error' in envelope || 'status' in envelope)
        reject('receipt');
      const receipt = record(envelope.result);
      network(receipt);
      const tx = seen.get(hash(receipt.transactionHash));
      if (!tx || tx.entry.receipt) reject('receipt');
      const { evidence, needsReview, otherRecipients } = compareReceipt(
        receipt,
        tx,
        wallet,
        page,
        row,
        occupied,
      );
      tx.entry.receipt = evidence;
      if (Object.keys(otherRecipients).length) tx.entry.otherRecipients = otherRecipients;
      if (
        tx.feeCandidate &&
        !needsReview &&
        !('maxFeePerBlobGas' in receipt || 'blobVersionedHashes' in receipt)
      )
        tx.entry.failedFeeEth = ether(BigInt(evidence.executionFeeWei));
      if (needsReview && !tx.entry.reason) withhold(tx.entry, 'receiptActivity');
    } catch (error) {
      return {
        error: error instanceof Invalid && error.code === 'chain' ? 'chain' : 'receipt',
        page,
        row,
      };
    }
  }
  if (!seen.size) return { error: 'empty' };
  const ordered = [...seen.values()].sort((a, b) =>
    a.block !== b.block ? (a.block < b.block ? -1 : 1) : a.index < b.index ? -1 : 1,
  );
  // An account may also spend nonces on authorizations (EIP-7702).
  // Describe the interval without assuming transactions or enumerating its contents.
  const nonceGaps: EtherHistory['nonceGaps'] = [];
  let previous: NoncePosition | undefined;
  for (const {
    from,
    nonce,
    entry: { page, row },
  } of ordered) {
    if (from !== wallet) continue;
    const current = { page, row, nonce: String(nonce) };
    if (previous) {
      const distance = nonce - BigInt(previous.nonce);
      if (distance <= 0n) return { error: 'conflict', page, row };
      if (distance > 1n)
        nonceGaps.push({ after: previous, before: current, skipped: String(distance - 1n) });
    }
    previous = current;
  }
  const entries = ordered.map((t) => t.entry);
  const csv = [header];
  const review = ['file_number,transaction_number,timestamp,transaction_hash,reason'];
  for (const e of entries) {
    if (receipts.length && !e.receipt && !e.reason) withhold(e, 'missingReceipt');
    if (e.type === 'unknown') {
      review.push([e.page, e.row, e.timestamp, e.hash, e.reason].join(','));
      continue;
    }
    const sent = e.type === 'withdrawal' ? e.amount : '',
      received = e.type === 'deposit' ? e.amount : '';
    csv.push(
      [
        e.timestamp,
        e.type,
        sent && 'ETH',
        sent,
        received && 'ETH',
        received,
        e.fee && 'ETH',
        e.fee,
        'eth-1-' + e.hash,
      ].join(','),
    );
  }
  const render = (lines: string[]) => (lines.length > 1 ? lines.join('\r\n') + '\r\n' : '');
  return {
    entries,
    nonceGaps,
    duplicates,
    receiptCount: receipts.length,
    excluded: review.length - 1,
    csv: render(csv),
    review: render(review),
  };
}
