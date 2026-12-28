import { bech32, bech32m } from '@scure/base';
import { unzipSync } from 'fflate';
import { describe, it, expect, vi } from 'vitest';
import { bitcoinHistory } from '@svdt/importers/bitcoin';
import { archivePages, blockstream, lookupBitcoin, type BitcoinIndexer } from './bitcoin-indexer';
import { checkBitcoinWallet } from './bitcoin-wallet';
import { maxImportBytes } from './upload-limits';

const seg = (n: number) => bech32.encode('bc', [0, ...bech32.toWords(new Uint8Array(20).fill(n))]);
const wallet = seg(1),
  other = seg(2);
const tap = bech32m.encode('bc', [1, ...bech32m.toWords(new Uint8Array(32).fill(3))]);
const id = (i: number) => String(i).padStart(64, '0');
const tx = (i: number, owner = wallet) => ({
  txid: id(i),
  fee: 1,
  status: { confirmed: true, block_time: 1700000000 + i },
  vin: [
    {
      txid: id(i + 5000),
      vout: 0,
      is_coinbase: false,
      prevout: { scriptpubkey_address: other, value: 3 },
    },
  ],
  vout: [
    { scriptpubkey_address: owner, value: 1 },
    { scriptpubkey_address: tap, value: 1 },
  ],
});
const full = Array.from({ length: 25 }, (_, i) => tx(26 - i));
const bytes = (data: unknown) =>
  new TextEncoder().encode('\ufeff' + JSON.stringify(data, null, 2) + '\n');
const run = (
  provider: BitcoinIndexer,
  addresses: string = wallet,
  controller = new AbortController(),
) => lookupBitcoin(addresses, controller.signal, () => {}, provider);
function fixture(expected = 1, rows: unknown = [tx(1)]) {
  return { summary: vi.fn(async () => expected), page: vi.fn(async () => bytes(rows)) };
}
describe('opt-in Bitcoin history lookup with synthetic responses', () => {
  it('consumes the last ID cursor, checks both counts and keeps original bytes separately', async () => {
    const provider = fixture(26);
    const first = bytes(full),
      second = bytes([tx(1)]);
    provider.page.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const r = await run(provider, wallet.toUpperCase() + ' ' + wallet);
    if ('error' in r) throw new Error(r.error);
    expect(provider.summary).toHaveBeenCalledTimes(2);
    expect(provider.page).toHaveBeenCalledTimes(2);
    expect(provider.page).toHaveBeenNthCalledWith(
      2,
      wallet,
      id(2),
      maxImportBytes - first.length,
      expect.any(AbortSignal),
    );
    const zip = unzipSync(new Uint8Array(await archivePages(r.raw).arrayBuffer()));
    expect(zip).toEqual({ 'page-001.json': first, 'page-002.json': second });
    const result = bitcoinHistory(wallet, r.pages);
    if ('error' in result) throw new Error(result.error);
    expect(result.rows).toHaveLength(26);
    expect(result.rows[0]?.amount).toBe('0.00000001');
  });
  it('allows overlap across addresses and counts it once', async () => {
    const provider = fixture();
    const addresses = wallet + '\n' + tap;
    const r = await run(provider, addresses);
    if ('error' in r) throw new Error(r.error);
    expect(bitcoinHistory(addresses, r.pages)).toMatchObject({
      duplicates: 1,
      rows: [{ amount: '0.00000002' }],
    });
    expect(provider.summary).toHaveBeenCalledTimes(4);
  });
  it('supports legacy checksums and skips empty addresses', async () => {
    const provider = fixture(0);
    expect(await run(provider, '1111111111111111111114oLvT2')).toEqual({ pages: [], raw: [] });
    expect(provider.page).not.toHaveBeenCalled();
  });
  it.each([
    'xpub' + 'a'.repeat(60),
    '1111111111111111111114oLvT3',
    wallet.slice(0, -1) + (wallet.endsWith('x') ? 'q' : 'x'),
    'BC' + tap.slice(2),
    bech32.encode('bc', [1, ...bech32.toWords(new Uint8Array(32))]),
    Array.from({ length: 21 }, (_, i) => seg(i)).join(' '),
  ])('validates the whole list before sharing any part (%#)', async (invalid) => {
    const provider = fixture();
    expect(await run(provider, wallet + ' ' + invalid)).toEqual({ error: 'invalidWallet' });
    expect(provider.summary).not.toHaveBeenCalled();
  });
  it.each([
    fixture(2),
    fixture(1, [tx(1, other)]),
    fixture(1, [{ ...tx(1), status: { confirmed: false } }]),
    fixture(1, [{ ...tx(1), txid: '../' }]),
    fixture(2, [tx(1), tx(1)]),
    fixture(26, full),
    fixture(1, { secret: 'hidden' }),
  ])('rejects incomplete or unrelated pages (%#)', async (provider) => {
    expect(await run(provider)).toEqual({ error: 'incomplete' });
  });
  it('discards partial history if the count changes', async () => {
    const provider = fixture();
    provider.summary.mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    expect(await run(provider)).toEqual({ error: 'incomplete' });
  });
  it('halts pagination on cancellation', async () => {
    const provider = fixture(26, full);
    const controller = new AbortController();
    provider.page.mockImplementationOnce(async () => {
      controller.abort();
      return bytes(full);
    });
    expect(await run(provider, wallet, controller)).toEqual({ error: 'cancelled' });
    expect(provider.page).toHaveBeenCalledTimes(1);
  });
  it('enforces aggregate limits before and during pagination', async () => {
    const provider = fixture(2501);
    expect(await run(provider)).toEqual({ error: 'oversize' });
    expect(provider.page).not.toHaveBeenCalled();
    const huge = fixture(26);
    huge.page
      .mockResolvedValueOnce(bytes(full))
      .mockResolvedValueOnce(new Uint8Array(maxImportBytes));
    expect(await run(huge)).toEqual({ error: 'oversize' });
  });
  it('uses the fixed HTTPS endpoint without credentials, referrer, cache or redirects', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify([tx(1)])));
    await blockstream(request).page(wallet, id(2), maxImportBytes, new AbortController().signal);
    expect(request).toHaveBeenCalledWith(
      'https://blockstream.info/api/address/' + wallet + '/txs/chain/' + id(2),
      {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: expect.any(AbortSignal),
      },
    );
  });
  it('uses confirmed counts and checks summary ownership', async () => {
    for (const owner of [other, wallet]) {
      const provider = blockstream(
        async () =>
          new Response(
            JSON.stringify({
              address: owner,
              chain_stats: { tx_count: 0 },
              mempool_stats: { tx_count: 2 },
            }),
          ),
      );
      if (owner === wallet)
        expect(await provider.summary(wallet, new AbortController().signal)).toBe(0);
      else expect(await run(provider)).toEqual({ error: 'incomplete' });
    }
  });
  it.each([
    [429, 'limited'],
    [503, 'network'],
    [200, 'incomplete'],
  ] as const)('maps HTTP %s without echoing response text', async (status, error) => {
    expect(
      await run(blockstream(async () => new Response('private provider content', { status }))),
    ).toEqual({ error });
  });
  it('rejects oversized streams even without content length', async () => {
    const provider = blockstream(async () => new Response(new Uint8Array(16385)));
    expect(await run(provider)).toEqual({ error: 'oversize' });
  });
});

describe('local wallet verification before reading saved files', () => {
  function check(text: string, signal = new AbortController().signal) {
    return checkBitcoinWallet(text, 256, signal);
  }
  it('retains entry order and counts each distinct address once even at the limit', async () => {
    const owners = Array.from({ length: 256 }, (_, i) => seg(i));
    const text = owners.join('\n') + ' ' + wallet.toUpperCase();
    expect(await check(text)).toEqual({ owners });
    expect(await check(text + ' ' + tap)).toEqual({ error: 'walletLimit', entry: 258 });
    expect(bitcoinHistory(text, [])).toEqual({ error: 'empty' });
    expect(bitcoinHistory(text + ' ' + tap, [])).toEqual({ error: 'addresses' });
  });
  it('identifies the first invalid entry without returning any address', async () => {
    const legacy = '1111111111111111111114oLvT2';
    expect(await check([tap, wallet, legacy].join(' '))).toEqual({ owners: [tap, wallet, legacy] });
    for (const invalid of [
      legacy.slice(0, -1) + '3',
      wallet.slice(0, -1) + (wallet.endsWith('x') ? 'q' : 'x'),
      'private-entry',
      bech32.encode('bc', [1, ...bech32.toWords(new Uint8Array(32))]),
    ]) {
      expect(await check([wallet, '', wallet.toUpperCase(), invalid, tap].join('\n'))).toEqual({
        error: 'walletEntry',
        entry: 3,
      });
    }
  });
  it('keeps legacy addresses out of a preview when browser checks are unavailable', async () => {
    vi.stubGlobal('crypto', {});
    try {
      expect(await check(wallet + ' 1111111111111111111114oLvT2')).toEqual({
        error: 'walletUnavailable',
        entry: 2,
      });
      expect(await check(wallet)).toEqual({ owners: [wallet] });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('stops on invalidation during asynchronous address checks', async () => {
    const controller = new AbortController();
    const checked = check(wallet + ' ' + tap, controller.signal);
    controller.abort();
    await expect(checked).rejects.toMatchObject({ name: 'AbortError' });
  });
});
