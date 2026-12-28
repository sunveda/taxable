import { expect, it } from 'vitest';
import { etherHistory, selectedFailedFees } from '../src/ether';
import { importCsv } from '../src';

const owner = '0x' + 'a'.repeat(40),
  other = '0x' + 'b'.repeat(40),
  contract = '0x' + 'c'.repeat(40);
const word = (n: bigint) => '0x' + n.toString(16).padStart(64, '0');
const topic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const addressTopic = (s: string) => word(BigInt(s));
const id = word(2n),
  blockHash = word(333n);
const tx = {
  hash: id,
  blockNumber: '100',
  blockHash,
  transactionIndex: '5',
  timeStamp: '1735689600',
  from: owner,
  to: other,
  value: '1000000000000000001',
  gas: '53000',
  gasPrice: '10000000001',
  gasUsed: '21000',
  nonce: '5',
  input: '0x',
  isError: '0',
  txreceipt_status: '1',
  confirmations: '9',
};
const incoming = { ...tx, hash: word(3n), transactionIndex: '6', from: other, to: owner };
const page = (...result: unknown[]) => JSON.stringify({ status: '1', message: 'OK', result });
const pos = { transactionHash: id, blockHash, blockNumber: '0x64', transactionIndex: '0x5' };
const result = {
  ...pos,
  type: '0x2',
  status: '0x1',
  from: owner,
  to: other,
  gasUsed: '0x5208',
  effectiveGasPrice: '0x2540be401',
  logs: [],
};
const rpc = (item: unknown) => ({ jsonrpc: '2.0', result: item, id: 1 });
const receipt = (overrides: object = {}) => JSON.stringify(rpc({ ...result, ...overrides }));
function read(...files: string[]) {
  const data = etherHistory(owner, files);
  if ('error' in data) throw new Error(data.error);
  return data;
}
const log = (logIndex: string, from: string, to: string, value: bigint) => ({
  ...pos,
  address: contract,
  removed: false,
  logIndex,
  topics: [topic, addressTopic(from), addressTopic(to)],
  data: word(value),
});
const debit = log('0x1', owner, other, 3n);
it('joins a batch by hash across files and checks fees without charging the receiver', () => {
  const received = {
    ...result,
    from: other,
    to: owner,
    transactionHash: incoming.hash,
    transactionIndex: '0x6',
  };
  const pages = page(tx, incoming);
  const history = read(JSON.stringify([rpc(received), rpc(result)]), pages, pages);
  expect(history.csv).toBe(read(pages).csv);
  expect(history.receiptCount).toBe(2);
  expect(history.duplicates).toBe(2);
  expect(history.entries[0]?.receipt).toMatchObject({
    page: 1,
    row: 2,
    executionFeeWei: '210000000021000',
    payer: 'wallet',
  });
  expect(history.entries[1]?.receipt).toMatchObject({ page: 1, row: 1, payer: 'other' });
  expect(importCsv(history.csv, { accountId: 'fixture' }).events.map((e) => e.kind)).toEqual([
    'external_withdrawal',
    'fee',
    'external_deposit',
  ]);
});
it('withholds missing receipts without excluding a separately matched payment', () => {
  const history = read(page(tx, incoming), receipt());
  expect(history.csv).toBe(read(page(tx)).csv);
  expect(history.entries[1]).toMatchObject({
    type: 'unknown',
    reason: 'missingReceipt',
    amount: '',
    fee: '',
  });
  expect(history.review).toContain(incoming.hash + ',missingReceipt');
});
it('keeps exact gross and net movements per contract including self logs and zero values', () => {
  const huge = 2n ** 256n - 1n;
  const logs = [
    debit,
    log('0x2', other, owner, huge),
    log('0x3', owner, owner, 4n),
    { ...log('0x4', owner, other, 8n), address: other },
    log('0x5', other, owner, 0n),
  ];
  const data = read(receipt({ logs }), page(tx));
  expect(data.csv).toBe('');
  expect(data.entries[0]).toMatchObject({ reason: 'receiptActivity', amount: '', fee: '' });
  expect(data.entries[0]?.receipt?.movements).toEqual([
    {
      asset: '1:' + contract,
      receivedRaw: String(huge + 4n),
      sentRaw: '7',
      netRaw: String(huge - 3n),
      logIndices: ['1', '2', '3', '5'],
    },
    { asset: '1:' + other, receivedRaw: '0', sentRaw: '8', netRaw: '-8', logIndices: ['4'] },
  ]);
  expect(data.review).not.toContain(contract);
});
it('keeps unsupported shapes and unrelated logs out of the fungible breakdown', () => {
  const logs = [
    { ...debit, topics: [...debit.topics, word(5n)], data: '0x' },
    { ...debit, logIndex: '0x2', address: '0xfffffffffffffffffffffffffffffffffffffffe' },
    { ...debit, logIndex: '0x3', topics: [topic, word(2n ** 180n), addressTopic(owner)] },
    log('0x4', other, contract, 4n),
    { ...debit, logIndex: '0x5', topics: [], data: '0x' },
  ];
  const data = read(page({ ...tx, input: '0x1234' }), receipt({ logs }));
  expect(data.entries[0]).toMatchObject({
    reason: 'interaction',
    receipt: { logCount: 5, movements: [] },
  });
  expect(data.csv).toBe('');
});
const failedTx = { ...tx, isError: '1', txreceipt_status: '0', input: '0x1234' };
const failedReceipt = { status: '0x0' };

it('exports only selected failed gas in block order, preserving the original review and payment CSVs', () => {
  const pages = page(failedTx, incoming);
  const history = read(
    pages,
    pages,
    receipt(failedReceipt),
    receipt({
      from: other,
      to: owner,
      transactionHash: incoming.hash,
      transactionIndex: '0x6',
    }),
  );
  expect(history.csv).toBe(read(page(incoming)).csv);
  expect(history.review).toBe(read(pages).review);
  expect(history.entries[0]?.failedFeeEth).toBe('0.000210000000021000');
  expect(selectedFailedFees(history.entries, new Set())).toEqual({
    csv: '',
    count: 0,
    totalEth: '0.000000000000000000',
  });
  const fees = selectedFailedFees(history.entries, new Set([id, incoming.hash]));
  expect(fees).toMatchObject({ count: 1, totalEth: '0.000210000000021000' });
  expect(fees.csv).not.toContain(owner);
  expect(fees.csv).not.toContain(other);
  expect(fees.csv).not.toContain(incoming.hash);
  const imported = importCsv(fees.csv, { accountId: 'mainnet' });
  expect(imported.warnings).toEqual([]);
  expect(imported.events).toMatchObject([
    {
      kind: 'fee',
      id: 'canonical:mainnet:eth-1-' + id,
      fee: { asset: 'ETH', quantity: '0.000210000000021' },
    },
  ]);
  expect(imported.events[0]).not.toHaveProperty('sent');
  expect(imported.events[0]).not.toHaveProperty('received');
});

it('keeps exact totals over the safe integer range and selected subsets across receipt batches', () => {
  const large = 9007199254740993n;
  const second = {
    ...failedTx,
    hash: word(8n),
    transactionIndex: '7',
    nonce: '6',
    gasPrice: String(large),
  };
  const data = read(
    page(second, failedTx),
    JSON.stringify([
      rpc({
        ...result,
        ...failedReceipt,
        transactionHash: second.hash,
        transactionIndex: '0x7',
        effectiveGasPrice: '0x' + large.toString(16),
      }),
      rpc({ ...result, ...failedReceipt }),
    ]),
  );
  const all = selectedFailedFees(data.entries, new Set([second.hash, id]));
  expect(all.count).toBe(2);
  expect(all.csv.indexOf(id)).toBeLessThan(all.csv.indexOf(second.hash));
  expect(all.totalEth.replace('.', '')).toBe(String((large + 10000000001n) * 21000n));
  const one = selectedFailedFees(data.entries, new Set([second.hash]));
  expect(one.csv).not.toContain(id);
  expect(one.totalEth.replace('.', '')).toBe(String(large * 21000n));
});

it('keeps unsupported or unpaid failures out of the fee export', () => {
  const fromOther = { from: other, to: owner };
  for (const history of [
    read(page(failedTx)),
    read(page(tx), receipt()),
    read(page({ ...failedTx, ...fromOther }), receipt({ ...failedReceipt, ...fromOther })),
    read(
      page({ ...failedTx, gasPrice: '0' }),
      receipt({ ...failedReceipt, effectiveGasPrice: '0x0' }),
    ),
    read(page(failedTx), receipt({ ...failedReceipt, type: '0x3' })),
    read(page(failedTx), receipt({ ...failedReceipt, blobGasPrice: '0x1' })),
    read(page({ ...failedTx, blobGasUsed: '0' }), receipt(failedReceipt)),
    read(page({ ...failedTx, blobVersionedHashes: [] }), receipt(failedReceipt)),
    read(page(failedTx), receipt({ ...failedReceipt, contractAddress: contract })),
    read(page({ ...failedTx, contractAddress: contract }), receipt(failedReceipt)),
  ]) {
    expect(history.entries[0]?.failedFeeEth).toBeUndefined();
    expect(selectedFailedFees(history.entries, new Set([id])).csv).toBe('');
  }
  for (const conflicting of [failedTx, { ...failedTx, blobGasUsed: '0' }]) {
    const otherCopy = conflicting === failedTx ? { ...failedTx, blobGasUsed: '0' } : failedTx;
    expect(etherHistory(owner, [page(conflicting, otherCopy), receipt(failedReceipt)])).toEqual({
      error: 'conflict',
      page: 1,
      row: 2,
    });
  }
});

it('keeps failed transactions and their fees out of the standard payment CSV', () => {
  const data = read(
    page({ ...tx, isError: '1', txreceipt_status: '0' }),
    receipt({ status: '0x0' }),
  );
  expect(data.entries[0]).toMatchObject({
    reason: 'failed',
    fee: '',
    receipt: { executionFeeWei: '210000000021000' },
  });
  expect(data.csv).toBe('');
});
it.each([
  { gasUsed: '0x5209' },
  { effectiveGasPrice: '0x1' },
  { gasUsed: '0x05208' },
  { status: '0x0' },
  { from: other },
  { to: null },
  { blockHash: word(9n) },
  { blockNumber: '0x65' },
  { transactionIndex: '0x6' },
  { transactionHash: word(99n) },
  { logs: null },
  { logs: [{ ...debit, removed: true }] },
  { logs: [{ ...debit, transactionHash: word(8n) }] },
  { logs: [debit, debit] },
  { logs: [{ ...debit, logIndex: '0x5' }, debit] },
  { logs: [{ ...debit, data: '0x1' }] },
])('rejects contradictory receipt data at the exact batch position (%#)', (changes) => {
  expect(etherHistory(owner, [page(tx), receipt(changes)])).toEqual({
    error: 'receipt',
    page: 2,
    row: 1,
  });
});
it('rejects duplicate receipts, errors, empty batches and foreign network hints', () => {
  expect(etherHistory(owner, [page(tx), JSON.stringify([rpc(result), rpc(result)])])).toEqual({
    error: 'receipt',
    page: 2,
    row: 2,
  });
  for (const bad of [
    rpc(null),
    [],
    { ...rpc(result), error: 'private string' },
    { ...rpc(result), jsonrpc: '1.0' },
  ]) {
    expect(etherHistory(owner, [page(tx), JSON.stringify(bad)])).toMatchObject({
      error: 'receipt',
      page: 2,
    });
  }
  expect(etherHistory(owner, [page(tx), receipt({ chainId: 10 })])).toMatchObject({
    error: 'chain',
    page: 2,
  });
});
it('checks optional type hints across pages and the receipt', () => {
  const typed = { ...tx, type: '2' };
  expect(read(page(typed), page({ ...tx, type: '0x2' }), receipt()).duplicates).toBe(1);
  expect(etherHistory(owner, [page(typed), receipt({ type: '0x1' })])).toEqual({
    error: 'receipt',
    page: 2,
    row: 1,
  });
  expect(etherHistory(owner, [page(typed, { ...tx, type: 0 })])).toEqual({
    error: 'conflict',
    page: 1,
    row: 2,
  });
});
it('rejects a repeated block log position across different receipts', () => {
  const second = {
    ...result,
    from: other,
    to: owner,
    transactionHash: incoming.hash,
    transactionIndex: '0x6',
    logs: [{ ...debit, transactionHash: incoming.hash, transactionIndex: '0x6' }],
  };
  expect(
    etherHistory(owner, [
      page(tx, incoming),
      receipt({ logs: [debit] }),
      JSON.stringify(rpc(second)),
    ]),
  ).toEqual({ error: 'receipt', page: 3, row: 1 });
});
it('holds new transaction types and blob charges out of the simple ETH CSV', () => {
  for (const extra of [{ type: '0x4' }, { blobGasUsed: '0x1' }])
    expect(read(page(tx), receipt(extra)).csv).toBe('');
});

it('counts only distinct positive recipients of the same contract and sender, regardless of log order', () => {
  const logs = [
    log('0x1', other, contract, 1n),
    log('0x2', other, owner, 1n),
    log('0x3', other, contract, 20n),
    log('0x4', other, other, 2n),
    log('0x5', other, word(0n), 2n),
    log('0x6', other, word(1n), 0n),
    log('0x7', contract, word(2n), 3n),
    { ...log('0x8', other, word(3n), 3n), address: other },
    log('0x9', other, word(4n), 3n),
  ];
  const get = (items: typeof logs) => read(page(tx), receipt({ logs: items })).entries[0];
  expect(get(logs)?.otherRecipients).toEqual({ ['1:' + contract]: 2 });
  expect(get(logs)?.receipt?.movements.map((m) => m.logIndices)).toEqual([['2']]);
  expect(get([...logs, log('0xa', owner, owner, 2n)])?.otherRecipients).toEqual({
    ['1:' + contract]: 2,
  });
  expect(get([...logs, log('0xa', contract, owner, 2n)])?.otherRecipients).toEqual({
    ['1:' + contract]: 1,
  });
});
