import { createHash, createHmac, hash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { importCsv } from '@svdt/importers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportKrakenArchive, syncKraken } from '../src/kraken/archive';
import { krakenClient } from '../src/kraken/client';

const key = 'fixture-public',
  secret = Buffer.from('fixture-secret').toString('base64');
const info = { permissions: ['query-ledger'], query_from: '0', query_to: '0' };
const time = 1700000000.1787;
const row = (asset: string, amount: string) => ({
  refid: 'trade1',
  time,
  type: 'trade',
  subtype: '',
  aclass: 'currency',
  asset,
  amount,
  fee: '0.00000001',
  balance: '8',
});
const page = (ledger: Record<string, ReturnType<typeof row>>, next?: string) => ({
  count: null,
  ledger,
  ...(next ? { cursor: { next } } : {}),
});
const reply = (result: unknown) => {
  const raw = Buffer.from(JSON.stringify({ result, error: [] }, null, 2) + '\n');
  return { raw, result };
};
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'svdt-kraken-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('read-only Kraken ledger sync', () => {
  it('archives exact response bytes and joins a trade across pages through the normal importer', async () => {
    const first = reply(page({ debit: row('ZUSD', '-100.000000001') }, 'second'));
    const last = reply(page({ credit: row('XXBT', '0.0010000000001') }));
    const request = vi
      .fn()
      .mockResolvedValueOnce(reply(info))
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(last);
    const synced = await syncKraken(dir, key, request);
    expect(request.mock.calls.map((c) => c[0])).toEqual(['GetApiKeyInfo', 'Ledgers', 'Ledgers']);
    expect(request.mock.calls[2]![1]).toEqual({ ...request.mock.calls[1]![1], cursor: 'second' });
    const csv = readFileSync(synced.path, 'utf8');
    const parsed = importCsv(csv, { accountId: 'test' });
    expect(parsed.events[0]).toMatchObject({
      kind: 'trade',
      id: 'kraken:test:trade1',
      received: { asset: 'BTC', quantity: '0.0009999900001' },
    });
    expect(csv).toContain('"0.0010000000001"');
    expect(synced.rows).toBe(2);
    const db = new DatabaseSync(join(dir, 'archive.sqlite'), { readOnly: true });
    try {
      const stored = db
        .prepare('SELECT original FROM pages WHERE sha256=?')
        .get(hash('sha256', first.raw))!;
      expect(Buffer.from(stored.original as Uint8Array)).toEqual(first.raw);
      expect(db.prepare('SELECT count(*) AS count FROM pages').get()?.count).toBe(2);
    } finally {
      db.close();
    }
    expect(exportKrakenArchive(dir).path).toBe(synced.path);
    const refresh = vi
      .fn()
      .mockResolvedValueOnce(reply(info))
      .mockResolvedValueOnce(
        reply(
          page({ debit: row('ZUSD', '-100.000000001'), credit: row('XXBT', '0.0010000000001') }),
        ),
      );
    expect((await syncKraken(dir, key, refresh)).path).toBe(synced.path);
    expect(refresh.mock.calls[1]![1]).toHaveProperty('start', Math.floor(time) - 3 * 86400);
  });
  it('keeps the committed archive after a failed page, rejects cursor loops and supports full backfill', async () => {
    const saved = await syncKraken(
      dir,
      key,
      vi
        .fn()
        .mockResolvedValueOnce(reply(info))
        .mockResolvedValueOnce(reply(page({ first: row('XXBT', '1') }))),
    );
    const broken = vi
      .fn()
      .mockResolvedValueOnce(reply(info))
      .mockResolvedValueOnce(reply(page({ other: row('XETH', '2') }, 'repeat')))
      .mockResolvedValueOnce(reply(page({ last: row('XETH', '3') }, 'repeat')));
    await expect(syncKraken(dir, key, broken)).rejects.toThrow('repeated a ledger cursor');
    expect(exportKrakenArchive(dir).path).toBe(saved.path);
    const full = vi
      .fn()
      .mockResolvedValueOnce(reply(info))
      .mockResolvedValueOnce(reply(page({})));
    expect((await syncKraken(dir, key, full, true)).rows).toBe(0);
    expect(full.mock.calls[1]![1]).not.toHaveProperty('start');
    const wrong = vi.fn();
    await expect(syncKraken(dir, 'different', wrong)).rejects.toThrow('different Kraken key');
    expect(wrong).not.toHaveBeenCalled();
  });
  it('replaces corrected or removed entries in the overlap and keeps older history', async () => {
    const old = { ...row('XETH', '5'), time: time - 10 * 86400 };
    const first = page({ old, keep: row('XXBT', '1'), removed: row('XETH', '2') });
    const load = (result: unknown) =>
      vi.fn().mockResolvedValueOnce(reply(info)).mockResolvedValueOnce(reply(result));
    await syncKraken(dir, key, load(first));
    const refreshed = await syncKraken(dir, key, load(page({ keep: row('XXBT', '3') })));
    const csv = readFileSync(refreshed.path, 'utf8');
    expect(refreshed.rows).toBe(2);
    expect(csv).toContain('"old"');
    expect(csv).not.toContain('"removed"');
    expect(csv).toContain('"XXBT","3"');
    // A counted response indicates an older API ignoring cursor pagination.
    await expect(syncKraken(dir, key, load({ ...page({}), count: 100 }))).rejects.toThrow();
    expect(exportKrakenArchive(dir).path).toBe(refreshed.path);
  });
  it('preserves later archived entries when the local clock moves backwards', async () => {
    const first = vi
      .fn()
      .mockResolvedValueOnce(reply(info))
      .mockResolvedValueOnce(reply(page({ entry: row('XXBT', '1') })));
    const original = await syncKraken(dir, key, first);
    const clock = vi.spyOn(Date, 'now').mockReturnValue((time - 60) * 1000);
    try {
      for (const full of [true, false]) {
        const request = vi
          .fn()
          .mockResolvedValueOnce(reply(info))
          .mockResolvedValueOnce(reply(page({})));
        await expect(syncKraken(dir, key, request, full)).rejects.toThrow('clock');
        expect(request).toHaveBeenCalledTimes(1);
        expect(exportKrakenArchive(dir).path).toBe(original.path);
      }
    } finally {
      clock.mockRestore();
    }
  });
  it.each([
    { ...info, permissions: ['query-ledger', 'withdraw-funds'] },
    { ...info, permissions: ['query-ledger', 'unknown'] },
    { ...info, permissions: ['query-funds'] },
    { ...info, query_from: '123' },
  ])('checks the key before requesting history', async (restricted) => {
    const request = vi.fn().mockResolvedValue(reply(restricted));
    await expect(syncKraken(dir, key, request)).rejects.toThrow();
    expect(request.mock.calls).toEqual([['GetApiKeyInfo']]);
    expect(() => exportKrakenArchive(dir)).toThrow('No completed sync');
  });
  it('retries a temporary failure on the same page with a new nonce and respects Retry-After', async () => {
    let now = Date.now();
    const waits: number[] = [];
    const last = reply(page({ credit: row('XXBT', '1') }));
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: [], result: info }))
      .mockResolvedValueOnce(
        Response.json({ error: [], result: page({ debit: row('ZUSD', '-5') }, 'next') }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'retry-after': '20' } }))
      .mockResolvedValueOnce(new Response(new Uint8Array(last.raw)));
    const client = krakenClient(key, secret, {
      send,
      now: () => now,
      wait: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    const result = await syncKraken(dir, key, client);
    expect(result.rows).toBe(2);
    const bodies = send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies.map((b) => b.cursor)).toEqual([undefined, undefined, 'next', 'next']);
    expect(bodies[3].nonce - bodies[2].nonce).toBe(20_000);
    expect(waits).toEqual([6500, 6500, 20_000]);
  });
  it('bounds retries on a persistent outage and fails immediately on authentication errors', async () => {
    for (const [status, calls] of [
      [503, 4],
      [401, 1],
    ] as const) {
      const send = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => new Response(null, { status }));
      const client = krakenClient(key, secret, { send, wait: async () => {} });
      await expect(client('GetApiKeyInfo')).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(calls);
    }
  });
  it('signs the exact POST bytes, honors throttling and never follows redirects', async () => {
    let now = 1700000000000;
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'retry-after': '12' } }))
      .mockResolvedValueOnce(Response.json({ error: [], result: info }));
    const client = krakenClient(key, secret, {
      send,
      now: () => now,
      wait: async (ms = 0) => {
        now += ms;
      },
    });
    expect((await client('GetApiKeyInfo')).result).toEqual(info);
    expect(now).toBe(1700000012000);
    for (const [url, init] of send.mock.calls) {
      const body = String(init!.body);
      const nonce = String(JSON.parse(body).nonce);
      const path = '/0/private/GetApiKeyInfo';
      const digest = createHash('sha256')
        .update(nonce + body)
        .digest();
      expect(url).toBe('https://api.kraken.com' + path);
      expect(init!.redirect).toBe('error');
      expect(new Headers(init!.headers).get('api-sign')).toBe(
        createHmac('sha512', Buffer.from(secret, 'base64'))
          .update(Buffer.concat([Buffer.from(path), digest]))
          .digest('base64'),
      );
      expect(body).not.toContain(secret);
    }
  });
});
