import { base58 } from '@scure/base';
import { it, expect } from 'vitest';
import { importCsv } from '../src';
import { solanaHistory, solanaSource, selectedSolanaFees } from '../src/solana';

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

function listed(n: number) {
  const { slot, blockTime } = send(n);
  return {
    slot,
    blockTime,
    signature: key(n, 64),
    err: null,
    memo: 'private memo',
    confirmationStatus: 'finalized',
  };
}
it('builds a checklist from finalized signature pages without inventing payments', () => {
  const first = page([listed(3), listed(2)]);
  const second = page([listed(2), listed(1)]);
  const waiting = read(first, second);
  expect(waiting.entries).toEqual([]);
  expect(waiting.csv + waiting.review).toBe('');
  expect(waiting.coverage).toMatchObject({ total: 3, duplicates: 1 });
  expect(JSON.stringify(waiting)).not.toContain('private memo');
  const partial = read(page(send(2)), first, second);
  expect(partial.csv).toBe('');
  expect(partial.coverage?.missing).toEqual([
    { signature: key(3, 64), id: 1 },
    { signature: key(1, 64), id: 3 },
  ]);
  const rows = page(send(1), send(2), send(3));
  const complete = read(first, rows, second);
  expect(complete.coverage?.missing).toEqual([]);
  expect(complete.csv).toBe(read(rows).csv);
});
it('checks slots, known times, membership and outcomes in either file order', () => {
  for (const listing of [
    { ...listed(1), slot: 102 },
    { ...listed(1), blockTime: 123 },
    { ...listed(1), err: { InstructionError: [0, 'failure'] } },
  ])
    for (const files of [
      [page([listing]), page(send(1))],
      [page(send(1)), page([listing])],
    ])
      expect(solanaHistory(owner, files)).toMatchObject({ error: 'conflict' });
  expect(solanaHistory(owner, [page([listed(3)]), page(send(1))])).toEqual({
    error: 'outside',
    page: 2,
    row: 1,
  });
  expect(solanaHistory(owner, [page([listed(3)], [{ ...listed(3), slot: 102 }])])).toMatchObject({
    error: 'conflict',
  });
  const a = send(1);
  const fail = { InstructionError: [0, 'failure'] };
  const data = read(
    page([{ ...listed(1), blockTime: null, err: fail }], {
      ...a,
      meta: { ...a.meta, err: fail, status: { Err: fail } },
    }),
  );
  expect(data.coverage?.missing).toEqual([]);
  expect(data.excluded).toBe(1);
  expect(data.csv).toBe('');
});
it('rejects malformed, unordered, oversized and non-final signature pages', () => {
  expect(
    solanaHistory(owner, [JSON.stringify({ ...rpc([listed(1)]), address: other })]),
  ).toMatchObject({ error: 'unrelated' });
  for (const rows of [
    [],
    [listed(1), listed(2)],
    Array(1001).fill(listed(1)),
    ...[
      { signature: key(0, 64) },
      { slot: 0 },
      { confirmationStatus: 'confirmed' },
      { confirmationStatus: undefined },
      { err: undefined },
      { err: false },
      { cluster: 'testnet' },
      { address: other },
    ].map((fields) => [{ ...listed(1), ...fields }]),
  ])
    expect(solanaHistory(owner, [page(rows), page(send(1))])).toHaveProperty('error');
});

const token = (amount: string, change = {}) => ({
  accountIndex: 1,
  mint: key(8),
  programId: key(9),
  owner,
  uiTokenAmount: { amount, decimals: 6, uiAmount: 999, uiAmountString: 'not trusted' },
  ...change,
});
function balances(pre: unknown[], post: unknown[]) {
  const tx = send(9);
  return { ...tx, meta: { ...tx.meta, preTokenBalances: pre, postTokenBalances: post } };
}

it('keeps exact token account evidence for review without adding any import rows', () => {
  const tx = balances([token('18446744073709551615')], [token('0')]);
  const h = read(page(tx, send(1), tx));
  expect(h.csv).toBe(read(page(send(1))).csv);
  expect(h.duplicates).toBe(1);
  expect(h.excluded).toBe(1);
  expect(h.entries[1]?.tokenBalances).toEqual({
    incomplete: false,
    accounts: [
      {
        account: other,
        program: key(9),
        mint: key(8),
        decimals: 6,
        beforeRaw: '18446744073709551615',
        afterRaw: '0',
        deltaRaw: '-18446744073709551615',
      },
    ],
  });
  expect(h.review).not.toContain(key(8));
  expect(JSON.stringify(h)).not.toContain('not trusted');
});

it('resolves loaded writable and readonly accounts by index, ignoring other owners', () => {
  const pre = token('9007199254740992', { accountIndex: 4 });
  const post = token('9007199254740993', { accountIndex: 4 });
  const foreign = token('3', { owner: other });
  const a = token('7', { accountIndex: 3 });
  const tx = balances([foreign, pre, a], [a, post, foreign]);
  const versioned = {
    ...tx,
    version: 0,
    meta: {
      ...tx.meta,
      loadedAddresses: { writable: [key(6)], readonly: [key(7)] },
      preBalances: [...tx.meta.preBalances, 1, 1],
      postBalances: [...tx.meta.postBalances, 1, 1],
    },
  };
  const h = read(page(versioned));
  expect(h.entries[0]?.tokenBalances?.accounts.map((a) => [a.account, a.deltaRaw])).toEqual([
    [key(7), '1'],
    [key(6), '0'],
  ]);
  expect(h.csv).toBe('');
});

it('leaves unpaired sides unknown, including reassigned accounts and absent ownership', () => {
  const a = token('2');
  for (const b of [[], [token('3', { owner: other })], [token('3', { owner: undefined })]]) {
    for (const tx of [balances([a], b), balances(b, [a])]) {
      const data = read(page(tx)).entries[0]?.tokenBalances;
      expect(data?.incomplete).toBe(true);
      expect(data?.accounts).toHaveLength(1);
      expect(data?.accounts[0]?.deltaRaw).toBeUndefined();
    }
  }
});

it('withholds ambiguous token evidence without trusting UI fields or invalidating other replies', () => {
  const a = token('2');
  for (const bad of [
    [a, a],
    [{}],
    [token('3', { mint: key(7) })],
    [token('3', { programId: key(7) })],
    [token('3', { uiTokenAmount: { amount: '3', decimals: 5 } })],
    [token('3', { accountIndex: 99 })],
    [token('3', { programId: undefined })],
    [token('18446744073709551616')],
    [token('1.0')],
    [token('-1')],
    [token('01')],
  ]) {
    const h = read(page(send(1), balances([a], bad)));
    expect(h.entries[1]?.tokenBalances).toEqual({ accounts: [], incomplete: true });
    expect(h.csv).toBe(read(page(send(1))).csv);
  }
  const tx = balances([a], [token('5')]);
  for (const row of [
    { ...tx, version: 1 },
    { ...tx, meta: { ...tx.meta, err: 'failed' } },
  ]) {
    expect(read(page(row)).entries[0]?.tokenBalances).toBeUndefined();
  }
});

function paymentV0(n: number, reverse = false, lookup = true) {
  const tx = send(n, reverse);
  const msg = tx.transaction.message;
  const [payer, recipient] = msg.accountKeys;
  const balances = (values: number[]) => (lookup ? [values[0]!, values[2]!, values[1]!] : values);
  return {
    ...tx,
    version: 0,
    transaction: {
      ...tx.transaction,
      message: {
        ...msg,
        accountKeys: lookup ? [payer!, program] : msg.accountKeys,
        instructions: lookup
          ? [{ ...msg.instructions[0]!, accounts: [0, 2], programIdIndex: 1 }]
          : msg.instructions,
        addressTableLookups: lookup
          ? [{ accountKey: key(7), writableIndexes: [255], readonlyIndexes: [] as number[] }]
          : [],
      },
    },
    meta: {
      ...tx.meta,
      loadedAddresses: { writable: lookup ? [recipient!] : [], readonly: [] as string[] },
      preBalances: balances(tx.meta.preBalances),
      postBalances: balances(tx.meta.postBalances),
    },
  };
}
it('round-trips static and lookup v0 payments with exact payer fees and unchanged legacy CSV', () => {
  const reference = read(page(send(1), send(2, true)));
  for (const lookup of [false, true]) {
    const sent = paymentV0(1, false, lookup),
      received = paymentV0(2, true, lookup);
    const data = read(page(received, sent), page(received));
    expect(data.csv).toBe(reference.csv);
    expect(data.review).toBe('');
    expect(data.duplicates).toBe(1);
    expect(data.entries.map((e) => [e.delta, e.fee])).toEqual([
      ['-1.000005000', '0.000005000'],
      ['1.000000000', ''],
    ]);
    const imported = importCsv(data.csv, { accountId: 'wallet' });
    expect(imported.warnings).toEqual([]);
    expect(imported.events.map((event) => event.kind)).toEqual([
      'external_withdrawal',
      'fee',
      'external_deposit',
    ]);
  }
});
it('keeps incomplete, inconsistent or multi-account v0 layouts out of the import', () => {
  const v = paymentV0(1, true);
  const msg = v.transaction.message;
  const table = msg.addressTableLookups[0]!;
  const ix = msg.instructions[0]!;
  const change = (fields: object) => ({
    ...v,
    transaction: { ...v.transaction, message: { ...msg, ...fields } },
  });
  for (const tx of [
    { ...v, version: 'legacy' },
    { ...v, version: '0' },
    { ...v, version: 1 },
    change({ addressTableLookups: undefined }),
    change({ addressTableLookups: [] }),
    change({ addressTableLookups: [table, table] }),
    ...[
      { accountKey: 'missing' },
      { writableIndexes: [256] },
      { writableIndexes: [1, 1] },
      { writableIndexes: ['0'] },
      { writableIndexes: [] },
      { readonlyIndexes: [0] },
    ].map((fields) => change({ addressTableLookups: [{ ...table, ...fields }] })),
    change({ instructions: [{ ...ix, accounts: [0, 1] }] }),
    change({ instructions: [{ ...ix, programIdIndex: 2 }] }),
    change({ accountKeys: [other, key(9)] }),
    { ...v, meta: { ...v.meta, loadedAddresses: { writable: [], readonly: [owner] } } },
    { ...v, meta: { ...v.meta, postTokenBalances: [{}] } },
    { ...v, meta: { ...v.meta, err: 'failed' } },
    { ...paymentV0(1, false, false), meta: { ...send(1).meta, loadedAddresses: undefined } },
  ]) {
    const data = read(page(tx));
    expect(data.excluded).toBe(1);
    expect(data.csv).toBe('');
  }
});
it('rejects swapped, missing or conflicting resolved balances for a v0 payment', () => {
  const tx = paymentV0(1);
  for (const postBalances of [
    [1000000000, 1000000017, 1],
    [1000000000, 2, 1000000017],
    [1000000000, 1, 1000000018],
    [1000000000, 1],
  ]) {
    expect(
      solanaHistory(owner, [page({ ...tx, meta: { ...tx.meta, postBalances } })]),
    ).toMatchObject({ error: 'balances' });
  }
  expect(solanaHistory(owner, [page(tx, send(1))])).toMatchObject({ error: 'conflict' });
});

it('shows exact wallet balance differences after sorting and deduplication, including reviewed rows', () => {
  const later = send(3, true);
  const tx = send(2);
  const earlier = {
    ...tx,
    meta: {
      ...tx.meta,
      err: 'failed',
      status: { Err: 'failed' },
      preBalances: [1000005000, 17, 1],
      postBalances: [1000000000, 17, 1],
    },
  };
  const data = read(page(later, earlier), page(earlier));
  expect(data.balanceDifferences).toEqual([
    {
      after: { page: 1, row: 2, slot: '102', balance: '1.000000000' },
      before: { page: 1, row: 1, slot: '103', balance: '0.000000017' },
      difference: '-0.999999983',
    },
  ]);
  expect(data.csv).toEqual(read(page(later)).csv);
  expect(data.excluded).toBe(1);
  expect(data.duplicates).toBe(1);
});

it('does not compare across incomplete signature coverage or unknown same-slot order', () => {
  const a = send(2);
  const b = { ...send(3), slot: a.slot, blockTime: a.blockTime, transactionIndex: 1 };
  const incomplete = read(page([listed(4), listed(2), listed(1)], send(2), send(1)));
  expect(incomplete.balanceDifferences).toEqual([]);
  const unknown = { ...a, transactionIndex: undefined };
  expect(read(page(send(1), unknown, b, send(4))).balanceDifferences).toEqual([]);
  expect(read(page(send(1), b, a, send(4))).balanceDifferences).toHaveLength(3);
  expect(
    read(page({ ...send(1), transactionIndex: undefined }, unknown)).balanceDifferences,
  ).toHaveLength(1);
});

it('compares wallet balances above the safe integer range without rounding a one-lamport step', () => {
  const reply = (n: number, before: string, after: string) =>
    page(send(n))
      .replace('2000005000', before)
      .replace('[1000000000,', '[' + after + ',');
  const first = reply(1, '10000001000005000', '10000000000000000');
  const next = reply(2, '10000000000000001', '9999998999995001');
  expect(read(first, next).balanceDifferences).toMatchObject([{ difference: '0.000000001' }]);
  expect(read(first, reply(2, '10000000000000000', '9999998999995000')).balanceDifferences).toEqual(
    [],
  );
});

function failedPayment(tx: ReturnType<typeof send> | ReturnType<typeof paymentV0>, fee = 5000) {
  const err = { InstructionError: [0, { Custom: 1 }] };
  const postBalances = [...tx.meta.preBalances];
  postBalances[0] = postBalances[0]! - fee;
  return { ...tx, meta: { ...tx.meta, err, status: { Err: err }, fee, postBalances } };
}

it('exports selected wallet charges for failed legacy and v0 transfers without either attempted movement', () => {
  const one = failedPayment(send(1), 1);
  const two = failedPayment(paymentV0(2));
  const three = failedPayment(paymentV0(3, false, false), 3000);
  const payment = send(4);
  const history = read(page(three, two, one, payment), page(two));
  expect(history.csv).toEqual(read(page(payment)).csv);
  expect(history.duplicates).toBe(1);
  expect(history.excluded).toBe(3);
  expect(history.entries.map((e) => e.failedFeeSol)).toEqual([
    '0.000000001',
    '0.000005000',
    '0.000003000',
    undefined,
  ]);
  expect(history.review).toContain(key(1, 64) + ',failed,-0.000000001');
  expect(selectedSolanaFees(history, new Set()).csv).toBe('');
  const fees = selectedSolanaFees(history, new Set([key(4, 64), key(2, 64), key(1, 64)]));
  expect(fees).toMatchObject({ count: 2, totalSol: '0.000005001' });
  expect(fees.csv).not.toContain(owner);
  expect(fees.csv).not.toContain(other);
  const imported = importCsv(fees.csv, { accountId: 'wallet' });
  expect(imported.warnings).toEqual([]);
  expect(imported.events).toMatchObject([
    {
      kind: 'fee',
      id: 'canonical:wallet:sol-mainnet-' + key(1, 64),
      fee: { asset: 'SOL', quantity: '0.000000001' },
    },
    {
      kind: 'fee',
      id: 'canonical:wallet:sol-mainnet-' + key(2, 64),
      fee: { asset: 'SOL', quantity: '0.000005' },
    },
  ]);
  expect(imported.events.every((e) => !('sent' in e) && !('received' in e))).toBe(true);
});

it('requires a complete signature checklist before exposing or exporting failed fees', () => {
  const a = failedPayment(send(1));
  const incomplete = page([listed(2), { ...listed(1), err: a.meta.err }]);
  const partial = read(incomplete, page(a));
  expect(partial.entries[0]?.failedFeeSol).toBeUndefined();
  const picks = new Set([key(1, 64)]);
  expect(selectedSolanaFees(partial, picks).csv).toBe('');
  const full = read(incomplete, page(a, send(2)));
  expect(selectedSolanaFees(full, picks).count).toBe(1);
  expect(solanaHistory(owner, [page([listed(1)]), page(a)])).toMatchObject({ error: 'conflict' });
});

it('leaves unsupported failures, non-payers and contradictory fee evidence on the review list', () => {
  const a = failedPayment(send(1));
  const mutate = (meta: object) => ({ ...a, meta: { ...a.meta, ...meta } });
  const msg = a.transaction.message;
  for (const row of [
    failedPayment(send(1, true)),
    failedPayment(paymentV0(1, true)),
    failedPayment(send(1), 0),
    { ...a, version: 1 },
    { ...a, version: 0 },
    mutate({ postBalances: [2000000001, 17, 1] }),
    mutate({ postBalances: [2000000000, 18, 1] }),
    mutate({ postBalances: [2000000000, 17, 2] }),
    mutate({ fee: 5001 }),
    mutate({ status: { Ok: null } }),
    mutate({ status: { Err: { InstructionError: [0, 'different'] } } }),
    mutate({ err: { InstructionError: [1, 'wrong index'] }, status: undefined }),
    mutate({ err: { InstructionError: [0, { Custom: null }] }, status: undefined }),
    mutate({ err: { InstructionError: [0, { Custom: 4294967296 }] }, status: undefined }),
    mutate({ err: false, status: undefined }),
    mutate({ err: {}, status: undefined }),
    mutate({ rewards: [{}] }),
    mutate({ postTokenBalances: [{}] }),
    {
      ...a,
      transaction: {
        ...a.transaction,
        message: { ...msg, instructions: [...msg.instructions, ...msg.instructions] },
      },
    },
    {
      ...a,
      transaction: {
        ...a.transaction,
        message: { ...msg, instructions: [{ ...msg.instructions[0], data: '1234567890ab' }] },
      },
    },
  ]) {
    const history = read(page(row));
    expect(history.entries[0]).toMatchObject({ reason: 'failed', amount: '', fee: '' });
    expect(history.entries[0]?.failedFeeSol).toBeUndefined();
    expect(selectedSolanaFees(history, new Set([key(1, 64)])).count).toBe(0);
  }
});

it('sums exact lamports above the safe integer boundary and accepts omitted deprecated status', () => {
  const a = failedPayment(send(1));
  const raw = page({ ...a, meta: { ...a.meta, status: undefined } })
    .replace('"fee":5000', '"fee":9007199254740993')
    .replace('2000005000', '9007201254740993');
  expect(selectedSolanaFees(read(raw), new Set([key(1, 64)])).totalSol).toBe('9007199.254740993');
});
