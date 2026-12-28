// Saved eth_getTransactionReceipt results. Never resolve metadata or contact contracts.
export interface ReceiptEvidence {
  page: number;
  row: number;
  gasUsed: string;
  effectiveGasPriceWei: string;
  executionFeeWei: string;
  payer: 'wallet' | 'other';
  logCount: number;
  movements: {
    asset: string;
    receivedRaw: string;
    sentRaw: string;
    netRaw: string;
    logIndices: string[];
  }[];
}

type Expected = {
  txType: number | undefined;
  blockHash: string;
  block: bigint;
  index: bigint;
  from: string;
  to: string;
  failed: boolean;
  used: bigint;
  price: bigint;
  entry: { hash: string };
};

const transfer = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const system = '0xfffffffffffffffffffffffffffffffffffffffe';
function check(value: unknown): asserts value {
  if (!value) throw new Error('Invalid receipt');
}
function hex(value: unknown) {
  check(typeof value === 'string' && /^0x[0-9a-f]*$/i.test(value));
  return value.toLowerCase();
}
function quantity(value: unknown) {
  const encoded = hex(value);
  check(/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/.test(encoded));
  return BigInt(encoded);
}
function samePosition(record: Record<string, unknown>, tx: Expected) {
  check(
    hex(record.transactionHash) === tx.entry.hash &&
      hex(record.blockHash) === tx.blockHash &&
      quantity(record.transactionIndex) === tx.index &&
      quantity(record.blockNumber) === tx.block,
  );
}

export function compareReceipt(
  receipt: Record<string, unknown>,
  tx: Expected,
  wallet: string,
  page: number,
  row: number,
  occupied: Set<string>,
) {
  samePosition(receipt, tx);
  check(hex(receipt.from) === tx.from && (tx.to ? hex(receipt.to) === tx.to : receipt.to === null));
  check(quantity(receipt.status) === (tx.failed ? 0n : 1n));
  check(quantity(receipt.gasUsed) === tx.used && quantity(receipt.effectiveGasPrice) === tx.price);
  const type = quantity(receipt.type);
  check(type <= 127n && (tx.txType === undefined || BigInt(tx.txType) === type));
  const logs = receipt.logs;
  check(Array.isArray(logs) && (!tx.failed || !logs.length));
  const totals = new Map<string, { received: bigint; sent: bigint; logIndices: string[] }>();
  const ownerTopic = '0x' + '0'.repeat(24) + wallet.slice(2);
  // Keep only counts in the preview, never the other recipients' addresses.
  const recipients = new Map<string, Set<string>>();
  const credits = new Map<string, Set<string>>();
  const zeroTopic = '0x' + '0'.repeat(64);
  let last = -1n;
  for (const raw of logs) {
    const log = raw as Record<string, unknown>;
    check(log && typeof log === 'object' && log.removed === false);
    samePosition(log, tx);
    const index = quantity(log.logIndex);
    const key = tx.blockHash + ':' + index;
    check(index > last && !occupied.has(key));
    occupied.add(key);
    last = index;
    const contract = hex(log.address);
    check(contract.length === 42);
    check(Array.isArray(log.topics) && log.topics.length <= 4);
    const topics: string[] = log.topics.map(hex);
    const data = hex(log.data);
    check(topics.every((t) => t.length === 66) && data.length % 2 === 0);
    // NFTs can share the signature with indexed token IDs. System ETH logs
    // and unrecognized shapes provide no fungible-token evidence here.
    if (
      contract === system ||
      contract === '0x' + '0'.repeat(40) ||
      topics[0] !== transfer ||
      topics.length !== 3 ||
      data.length !== 66 ||
      !topics.slice(1).every((t) => t.startsWith('0x' + '0'.repeat(24)))
    )
      continue;
    const debit = topics[1] === ownerTopic,
      credit = topics[2] === ownerTopic;
    const sender = topics[1]!,
      recipient = topics[2]!;
    if (data !== zeroTopic && recipient !== zeroTopic && sender !== recipient) {
      const group = contract + sender;
      if (credit) {
        const sources = credits.get(contract) ?? new Set<string>();
        sources.add(group);
        credits.set(contract, sources);
      } else {
        const others = recipients.get(group) ?? new Set<string>();
        others.add(recipient);
        recipients.set(group, others);
      }
    }
    if (!debit && !credit) continue;
    const total = totals.get(contract) ?? { received: 0n, sent: 0n, logIndices: [] };
    if (credit) total.received += BigInt(data);
    if (debit) total.sent += BigInt(data);
    total.logIndices.push(String(index));
    totals.set(contract, total);
  }
  const evidence: ReceiptEvidence = {
    page,
    row,
    gasUsed: String(tx.used),
    effectiveGasPriceWei: String(tx.price),
    executionFeeWei: String(tx.used * tx.price),
    payer: tx.from === wallet ? 'wallet' : 'other',
    logCount: logs.length,
    movements: [...totals].map(([contract, t]) => ({
      asset: '1:' + contract,
      receivedRaw: String(t.received),
      sentRaw: String(t.sent),
      netRaw: String(t.received - t.sent),
      logIndices: t.logIndices,
    })),
  };
  const otherRecipients: Record<string, number> = {};
  for (const [contract, groups] of credits) {
    // Each sender crediting this wallet must independently meet the threshold.
    let minimum = Infinity;
    for (const group of groups) minimum = Math.min(minimum, recipients.get(group)?.size ?? 0);
    otherRecipients['1:' + contract] = minimum;
  }
  return {
    otherRecipients,
    evidence,
    needsReview:
      logs.length > 0 ||
      type > 2n ||
      !!receipt.contractAddress ||
      'blobGasUsed' in receipt ||
      'blobGasPrice' in receipt,
  };
}
