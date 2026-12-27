import { base58 } from '@scure/base';
import { it, expect } from 'vitest';
import { importCsv } from '../src';
import { solanaHistory, solanaSource } from '../src/solana';

const key = (n: number, size = 32) => base58.encode(new Uint8Array(size).fill(n));
const owner = key(1),
  other = key(2),
  program = key(0);
const send = (n: number, reverse = false) => {
  const accountKeys = reverse ? [other, owner, program] : [owner, other, program];
  return {
    slot: 100 + n,
    blockTime: 1735689600 + n,
    version: 'legacy',
    transactionIndex: 0,
    transaction: {
      signatures: [key(n, 64)],
      message: {
        accountKeys,
        recentBlockhash: key(4),
        header: {
          numRequiredSignatures: 1,
          numReadonlySignedAccounts: 0,
          numReadonlyUnsignedAccounts: 1,
        },
        instructions: [
          { programIdIndex: 2, accounts: [0, 1], data: '3Bxs3zzLZLuLQEYX', stackHeight: 1 },
        ],
      },
    },
    meta: {
      fee: 5000,
      err: null,
      status: { Ok: null },
      innerInstructions: [],
      preTokenBalances: [],
      postTokenBalances: [],
      rewards: [],
      loadedAddresses: { readonly: [], writable: [] },
      preBalances: [2000005000, 17, 1],
      postBalances: [1000000000, 1000000017, 1],
    },
  };
};
const rpc = (result: unknown) => ({ jsonrpc: '2.0', result, id: 1 });
const page = (...rows: unknown[]) => JSON.stringify(rows.map(rpc));
function read(...pages: string[]) {
  const data = solanaHistory(owner, pages);
  if ('error' in data) throw Error(JSON.stringify(data));
  return data;
}
it('round-trips canonical native transfers, charges only the payer and removes overlaps', () => {
  const out = send(2),
    input = send(1, true);
  const data = read(page(out, input), JSON.stringify({ ...rpc(out), id: 7 }));
  expect(solanaSource.status).toBe('unverified');
  expect(data.duplicates).toBe(1);
  expect(data.entries.map((e) => [e.type, e.delta, e.fee])).toEqual([
    ['deposit', '1.000000000', ''],
    ['withdrawal', '-1.000005000', '0.000005000'],
  ]);
  expect(data.csv).not.toContain(owner);
  expect(data.csv).not.toContain(other);
  const imported = importCsv(data.csv, { accountId: 'wallet' });
  expect(imported.warnings).toEqual([]);
  expect(imported.events).toMatchObject([
    {
      id: 'canonical:wallet:sol-mainnet-' + key(1, 64),
      kind: 'external_deposit',
      received: { asset: 'SOL', quantity: '1' },
    },
    {
      id: 'canonical:wallet:sol-mainnet-' + key(2, 64),
      kind: 'external_withdrawal',
      sent: { asset: 'SOL', quantity: '1' },
    },
    {
      id: 'canonical:wallet:sol-mainnet-' + key(2, 64) + ':fee',
      kind: 'fee',
      fee: { asset: 'SOL', quantity: '0.000005' },
    },
  ]);
});
it('checks exact source digits above Number precision and a single lamport', () => {
  const t = send(1);
  t.transaction.message.instructions[0]!.data = base58.encode(
    Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0),
  );
  t.meta.postBalances[1] = 18;
  const text = page(t)
    .replace('2000005000', '13086425097436982')
    .replace('1000000000', '13086425097431981');
  expect(read(text).entries[0]?.amount).toBe('0.000000001');
  expect(solanaHistory(owner, [text.replace('13086425097431981', '13086425097431980')])).toEqual({
    error: 'balances',
    page: 1,
    row: 1,
  });
});
it('keeps complex, failed, token and versioned activity separate with wallet deltas', () => {
  const a = send(1),
    b = send(2),
    c = send(3),
    d = send(4),
    e = send(5);
  const failed = {
    ...a,
    meta: {
      ...a.meta,
      err: { InstructionError: [0, 'secret'] },
      status: { Err: { InstructionError: [0, 'secret'] } },
      postBalances: [2000000000, 17, 1],
    },
  };
  b.transaction.message.instructions.push({ ...b.transaction.message.instructions[0]! });
  c.transaction.message.accountKeys[2] = key(8);
  const rows = read(
    page(
      failed,
      b,
      c,
      { ...d, version: 0 },
      { ...e, meta: { ...e.meta, postTokenBalances: [{}] } },
    ),
  );
  expect(rows.entries.map((r) => r.reason)).toEqual([
    'failed',
    'activity',
    'activity',
    'version',
    'activity',
  ]);
  expect(rows.entries[0]?.delta).toBe('-0.000005000');
  expect(rows.csv).toBe('');
  expect(rows.excluded).toBe(5);
  expect(rows.review).not.toContain('secret');
  expect(read(page(failed, send(6))).csv).toBe(read(page(send(6))).csv);
});
it('rejects conflicting duplicate signatures, block time and occupied slot positions', () => {
  const a = send(1),
    b = send(2);
  for (const row of [
    { ...a, slot: 1010 },
    { ...b, slot: a.slot },
    { ...b, slot: a.slot, blockTime: a.blockTime },
  ])
    expect(solanaHistory(owner, [page(a), page(row)])).toEqual({
      error: 'conflict',
      page: 2,
      row: 1,
    });
});
it('rejects network hints, unrelated addresses, malformed account keys, fees and balance evidence', () => {
  const a = send(1);
  const m = a.transaction.message;
  for (const [error, row] of [
    ['network', { ...a, cluster: 'devnet' }],
    ['network', { ...a, meta: { ...a.meta, network: 'testnet' } }],
    ['network', { ...a, confirmationStatus: 'processed' }],
    ['record', { ...a, blockTime: null }],
    ['record', { ...a, transaction: { ...a.transaction, signatures: [key(0, 64)] } }],
    [
      'record',
      {
        ...a,
        transaction: { ...a.transaction, message: { ...m, accountKeys: [owner, owner, program] } },
      },
    ],
    ['balances', { ...a, meta: { ...a.meta, postBalances: [1000000000, 1000000016, 2] } }],
    ['balances', { ...a, meta: { ...a.meta, fee: 4999 } }],
    ['balances', { ...a, meta: { ...a.meta, preBalances: [1] } }],
    ['record', { ...a, meta: { ...a.meta, fee: 0.99 } }],
  ] as const)
    expect(solanaHistory(owner, [page(send(2), row)])).toEqual({ error, page: 1, row: 2 });
  expect(solanaHistory(key(9), [page(a)])).toMatchObject({ error: 'unrelated' });
  for (const s of [program, owner + '0', key(2, 64), 'secret'])
    expect(solanaHistory(s, [page(a)])).toEqual({ error: 'address' });
  for (const file of [
    '{',
    '[]',
    JSON.stringify(rpc(null)),
    JSON.stringify({ ...rpc(a), error: {} }),
  ])
    expect(solanaHistory(owner, [file])).toHaveProperty('error');
});

it('preserves file order within unindexed slots and checks loaded address offsets', () => {
  const a = { ...send(3), transactionIndex: undefined };
  const b = { ...send(4), slot: a.slot, blockTime: a.blockTime, transactionIndex: undefined };
  const c = send(5);
  c.transaction.message.accountKeys[0] = key(7);
  const v0 = {
    ...c,
    version: 0,
    meta: {
      ...c.meta,
      loadedAddresses: { writable: [key(11)], readonly: [owner] },
      preBalances: [7, 8, 1, 15, 22],
      postBalances: [7, 8, 1, 16, 21],
    },
  };
  const preview = read(page(b, v0), page(a));
  expect(preview.entries.map((e) => e.signature)).toEqual([key(4, 64), key(3, 64), key(5, 64)]);
  expect(preview.entries[2]).toMatchObject({ reason: 'version', delta: '-0.000000001' });
  expect(preview.csv).not.toContain(key(5, 64));
});

it('withholds an ambiguous instruction and checks repeated results without type coercion', () => {
  const a = send(1);
  const message = a.transaction.message;
  const instructions = [{ ...message.instructions[0], parsed: {} }];
  const mixed = { ...a, transaction: { ...a.transaction, message: { ...message, instructions } } };
  expect(read(page(mixed)).csv).toBe('');
  expect(solanaHistory(owner, [page({ ...a, extra: 5 }, { ...a, extra: 'u5' })])).toMatchObject({
    error: 'conflict',
  });
});
