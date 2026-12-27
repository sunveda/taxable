import { base58 } from '@scure/base';
import { expect, it, vi } from 'vitest';
import { solanaHistory } from '@svdt/importers/solana';
import { lookupSolana, publicMainnet, type SolanaProvider } from './solana-indexer';
import { maxImportBytes } from './upload-limits';

const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
function key(n: number, length = 32) {
  const bytes = new Uint8Array(length).fill(7);
  new DataView(bytes.buffer).setUint32(0, n);
  return base58.encode(bytes);
}
const owner = key(1);
function info(n: number) {
  return {
    signature: key(n, 64),
    slot: n,
    blockTime: 1735689600 + n,
    confirmationStatus: 'finalized',
    err: null,
    memo: 'demo only',
  };
}
function transaction(n: number) {
  const { slot, blockTime, signature } = info(n);
  return {
    slot,
    blockTime,
    version: 'legacy',
    transaction: {
      signatures: [signature],
      message: {
        accountKeys: [owner, key(2), '1'.repeat(32)],
        recentBlockhash: key(4),
        header: {
          numRequiredSignatures: 1,
          numReadonlyUnsignedAccounts: 1,
          numReadonlySignedAccounts: 0,
        },
        instructions: [{ accounts: [0, 1], programIdIndex: 2, data: '3Bxs3zzLZLuLQEYX' }],
      },
    },
    meta: {
      err: null,
      fee: 5000,
      preBalances: [2000005000, 17, 1],
      postBalances: [1000000000, 1000000017, 1],
      innerInstructions: [],
      preTokenBalances: [],
      postTokenBalances: [],
      rewards: [],
    },
  };
}
function envelope(id: number, result: unknown) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}
function saved(...replies: unknown[]) {
  return vi.fn<SolanaProvider>(async ({ id }) => envelope(id, replies.shift()));
}
const signaturePage = [info(2), info(1)];

it('checks mainnet before disclosure, reads finalized transactions and rechecks the signature list', async () => {
  const source = saved(genesis, signaturePage, transaction(2), transaction(1), signaturePage);
  const progress = vi.fn();
  const view = await lookupSolana(' ' + owner + ' ', progress, source);
  if ('error' in view) throw Error(view.error);
  const list = [owner, { limit: 1000, commitment: 'finalized' }];
  const options = { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 };
  expect(source.mock.calls.map(([q]) => q)).toEqual([
    { method: 'getGenesisHash', id: 1, params: [] },
    { method: 'getSignaturesForAddress', id: 2, params: list },
    { method: 'getTransaction', id: 3, params: [key(2, 64), options] },
    { method: 'getTransaction', id: 4, params: [key(1, 64), options] },
    { method: 'getSignaturesForAddress', id: 5, params: list },
  ]);
  expect(progress.mock.calls.map(([p]) => p.progress)).toEqual([0, 1, 2]);
  expect(view.csv).toContain('withdrawal,SOL,1.000000000,,,SOL,0.000005000');
  expect(view.csv).not.toContain('demo only');
  expect(view.archive).toContain('demo only');
  const { archive, ...history } = view;
  expect(solanaHistory(owner, [archive!])).toEqual(history);
  expect(JSON.parse(archive!)).toHaveLength(3);
});
it('keeps digits larger than safe integers in the archive', async () => {
  const source = saved(genesis, [info(1)], transaction(1), [info(1)]);
  const view = await lookupSolana(owner, vi.fn(), async (...args) =>
    (await source(...args))
      .replace('2000005000', '10000001000005001')
      .replace('[1000000000,', '[10000000000000001,'),
  );
  expect(view).toHaveProperty('archive', expect.stringContaining('10000001000005001'));
});
it('never requests history for malformed input or an unexpected genesis hash', async () => {
  const source = saved('testnet');
  for (const value of ['', '1'.repeat(32), key(4, 64), owner + '0', 'private words'])
    expect(await lookupSolana(value, vi.fn(), source)).toEqual({ error: 'address' });
  expect(source).not.toHaveBeenCalled();
  expect(await lookupSolana(owner, vi.fn(), source)).toEqual({ error: 'network' });
  expect(source).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(source.mock.calls)).not.toContain(owner);
});
it('stops without an archive or CSV for empty, duplicated, swapped, conflicting and changed history', async () => {
  for (const [reason, ...replies] of [
    ['empty', []],
    ['incomplete', [info(1), info(1)]],
    ['incomplete', signaturePage, transaction(1)],
    ['incomplete', signaturePage, transaction(2), null],
    ['conflict', [info(1)], { ...transaction(1), slot: 2 }],
    ['incomplete', [info(1)], transaction(1), signaturePage],
    ['incomplete', [info(1)], transaction(1), []],
    ['network', [{ ...info(1), confirmationStatus: 'processed' }]],
  ]) {
    const source = saved(genesis, ...replies);
    expect(await lookupSolana(owner, vi.fn(), source)).toEqual(
      expect.objectContaining({ error: reason }),
    );
    expect(source).toHaveBeenCalledTimes(replies.length + 1);
  }
});
it('uses the oldest signature to check for overflow before starting a thousand requests', async () => {
  const full = Array.from({ length: 1000 }, (_, i) => info(1001 - i));
  const source = saved(genesis, full, [info(1)]);
  expect(await lookupSolana(owner, vi.fn(), source)).toEqual({ error: 'oversize' });
  expect(source.mock.calls[2]?.[0].params[1]).toEqual({
    before: key(2, 64),
    limit: 1,
    commitment: 'finalized',
  });
  expect(source).toHaveBeenCalledTimes(3);
});
it.each([
  ['stable', [], null],
  ['older history appears', [info(1)], 'oversize'],
  ['invalid final page', {}, 'incomplete'],
] as const)(
  'checks beyond the last signature again after a full lookup (%s)',
  async (_, tail, error) => {
    const full = Array.from({ length: 1000 }, (_, i) => info(1001 - i));
    const source = saved(
      genesis,
      full,
      [],
      ...full.map(({ slot }) => transaction(slot)),
      full,
      tail,
    );
    const result = await lookupSolana(owner, vi.fn(), source);
    if (error) expect(result).toEqual({ error });
    else {
      if ('error' in result) throw Error(result.error);
      expect(result.entries).toHaveLength(1000);
      expect(JSON.parse(result.archive!)).toHaveLength(1001);
    }
    expect(source).toHaveBeenCalledTimes(1005);
    expect(source.mock.calls.at(-1)?.[0]).toEqual({
      method: 'getSignaturesForAddress',
      id: 1005,
      params: [owner, { before: key(2, 64), limit: 1, commitment: 'finalized' }],
    });
  },
);
it('refuses misbound messages, error envelopes, invalid JSON and aggregate byte overflow', async () => {
  for (const text of [
    '{',
    envelope(2, genesis),
    JSON.stringify({ jsonrpc: '2.0', id: 1, error: {}, result: genesis }),
  ]) {
    expect(await lookupSolana(owner, vi.fn(), async () => text)).toEqual({ error: 'incomplete' });
  }
  const source = saved(genesis, [info(1)], transaction(1));
  expect(
    await lookupSolana(owner, vi.fn(), async (...args) => {
      const raw = await source(...args);
      return args[0].method === 'getTransaction' ? raw.padEnd(maxImportBytes - 1, ' ') : raw;
    }),
  ).toEqual({ error: 'oversize' });
});
it('uses a fixed endpoint without redirects, cookies or a referrer', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(envelope(1, 'wrong')));
  await lookupSolana(owner, vi.fn(), publicMainnet(request));
  expect(request).toHaveBeenCalledWith(
    'https://api.mainnet.solana.com',
    expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: expect.any(AbortSignal),
    }),
  );
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
    id: 1,
    method: 'getGenesisHash',
    params: [],
    jsonrpc: '2.0',
  });
});
it('bounds streaming replies and reports access, rate and provider failures without leaking the body', async () => {
  for (const [status, error] of [
    [403, 'denied'],
    [429, 'limited'],
    [503, 'unavailable'],
    [200, 'oversize'],
  ] as const) {
    const request = vi.fn<typeof fetch>(
      async () => new Response('private'.repeat(1000), { status }),
    );
    expect(await lookupSolana(owner, vi.fn(), publicMainnet(request))).toEqual({ error });
    expect(request).toHaveBeenCalledOnce();
  }
});

// Run the real paced transport against synthetic replies, without waiting on the clock.
async function interrupted(prefix: unknown[], stop: () => Response) {
  const count = prefix.length + 1;
  const request = vi.fn<typeof fetch>(async (): Promise<Response> => {
    if (!prefix.length) return stop();
    const body = envelope(request.mock.calls.length, prefix.shift())
      .replace('2000005000', '10000001000005001')
      .replace('[1000000000,', '[10000000000000001,');
    return new Response(body);
  });
  vi.useFakeTimers();
  try {
    const result = lookupSolana(owner, vi.fn(), publicMainnet(request));
    await vi.runAllTimersAsync();
    const view = await result;
    expect(request).toHaveBeenCalledTimes(count);
    return view;
  } finally {
    vi.useRealTimers();
  }
}

it('saves only checked replies after a rate limit and completes the same list offline', async () => {
  const partial = await interrupted(
    [genesis, signaturePage, transaction(2)],
    () => new Response('private refusal', { status: 429 }),
  );
  if ('error' in partial) throw Error(partial.error);
  expect(partial).toMatchObject({
    interruption: 'limited',
    entries: [],
    csv: '',
    review: '',
    coverage: { total: 2, missing: [{ signature: key(1, 64), id: 2 }] },
  });
  expect(partial.archive).toContain('10000001000005001');
  expect(partial.archive).not.toContain('private refusal');
  expect(JSON.parse(partial.archive!)).toHaveLength(2);
  expect(solanaHistory(owner, [partial.archive!])).toMatchObject({ csv: '' });
  const complete = solanaHistory(owner, [partial.archive!, envelope(2, transaction(1))]);
  expect(complete).toMatchObject({
    coverage: { missing: [] },
    entries: [{ slot: '1' }, { slot: '2' }],
  });
  expect(complete).toHaveProperty('csv', expect.stringContaining('withdrawal,SOL,1.000000000'));
});

it('offers recovery after a dropped request but never after invalid or unverified replies', async () => {
  const stopped = () => {
    throw new TypeError('private');
  };
  const prefix = [genesis, signaturePage, transaction(2)];
  expect(await interrupted([...prefix], stopped)).toMatchObject({
    interruption: 'unavailable',
    csv: '',
  });
  for (const failure of [
    () => new Response('busy', { status: 503 }),
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError('dropped'));
          },
        }),
      ),
  ]) {
    expect(await interrupted([...prefix], failure)).toMatchObject({
      interruption: 'unavailable',
      csv: '',
    });
  }
  expect(await interrupted([genesis, signaturePage], stopped)).toEqual({ error: 'unavailable' });
  expect(await interrupted([...prefix, transaction(1)], stopped)).toEqual({ error: 'unavailable' });
  expect(await interrupted([...prefix], () => new Response('private', { status: 403 }))).toEqual({
    error: 'denied',
  });
  expect(await interrupted([...prefix], () => new Response('{'))).toEqual({ error: 'incomplete' });
  expect(
    await interrupted([genesis, signaturePage, { ...transaction(2), slot: 10 }], stopped),
  ).toMatchObject({ error: 'conflict' });
});

it('replays a v0 payment to the loaded wallet with no fee attributed to the recipient', async () => {
  const tx = transaction(1);
  const msg = tx.transaction.message;
  const payment = {
    ...tx,
    version: 0,
    transaction: {
      ...tx.transaction,
      message: {
        ...msg,
        accountKeys: [key(2), '1'.repeat(32)],
        addressTableLookups: [{ accountKey: key(9), writableIndexes: [0], readonlyIndexes: [] }],
        instructions: [{ ...msg.instructions[0], accounts: [0, 2], programIdIndex: 1 }],
      },
    },
    meta: {
      ...tx.meta,
      loadedAddresses: { writable: [owner], readonly: [] },
      preBalances: [2000005000, 1, 17],
      postBalances: [1000000000, 1, 1000000017],
    },
  };
  const listing = [info(1)];
  const result = await lookupSolana(owner, vi.fn(), saved(genesis, listing, payment, listing));
  if ('error' in result) throw Error(result.error);
  const { archive, ...view } = result;
  expect(view.entries[0]).toMatchObject({ type: 'deposit', fee: '', amount: '1.000000000' });
  expect(view.excluded).toBe(0);
  expect(solanaHistory(owner, [archive!])).toEqual(view);
});
