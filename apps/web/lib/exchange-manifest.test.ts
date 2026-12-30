import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import {
  checkSavedCsv,
  compareChecksums,
  exchangeManifest,
  readExchangeManifest,
} from './exchange-manifest';
import { readWalletPages } from './wallet-pages';

const raw = ['\ufeff{"token":"private"}', '{"balance":"非公開"}'];
const csv = 'time,asset\r\n1,ETH\r\n';
const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const file = (value: unknown) => new File([JSON.stringify(value, null, 2)], 'private.json');
async function make(pages = raw, output = csv) {
  const manifest = await exchangeManifest('kraken-ledgers', pages.map(bytes), output);
  if (!manifest) throw new Error('Unavailable');
  return manifest;
}

it('checks exact CSV bytes without relying on the filename or MIME type', async () => {
  const current = await make();
  const check = (text: string) => checkSavedCsv(current, new File([text], 'renamed.txt'));
  expect(await check(csv)).toBe('same');
  expect(await check(csv.replace('ETH', 'BTC'))).toBe('different');
  expect(await check(csv.replaceAll('\r\n', '\n'))).toBe('different');
  expect(await check('\ufeff' + csv)).toBe('different');
});

it('skips file reads on size mismatch', async () => {
  const file = new File([csv + '!'], 'export.csv');
  const read = vi.spyOn(file, 'arrayBuffer');
  expect(await checkSavedCsv(await make(), file)).toBe('different');
  expect(read).not.toHaveBeenCalled();
});

it('separates interrupted CSV reads from mismatches and supports a retry', async () => {
  const current = await make();
  const file = new File([csv], 'export.csv');
  vi.spyOn(file, 'arrayBuffer')
    .mockRejectedValueOnce(Error('unavailable'))
    .mockResolvedValueOnce(bytes(''));
  expect(await checkSavedCsv(current, file)).toBe('unreadable');
  expect(await checkSavedCsv(current, file)).toBe('unreadable');
  expect(await checkSavedCsv(current, file)).toBe('same');
});

it('binds the exact original bytes before UTF-8 decoding and the exact CSV once', async () => {
  const originals = raw.map((s) => new File([s], 'private.json'));
  const read = vi.spyOn(originals[0]!, 'arrayBuffer');
  const buffers: ArrayBuffer[] = [];
  expect(await readWalletPages(originals, (b) => buffers.push(b))).toEqual({
    pages: [raw[0]!.slice(1), raw[1]],
  });
  const manifest = await exchangeManifest('kraken-ledgers', buffers, csv);
  expect(read).toHaveBeenCalledTimes(1);
  const digest = (s: string) => ({
    bytes: Buffer.byteLength(s),
    sha256: createHash('sha256').update(s).digest('hex'),
  });
  expect(manifest).toEqual({
    version: 1,
    source: 'kraken-ledgers',
    pages: raw.map((s, i) => ({ page: i + 1, ...digest(s) })),
    csv: digest(csv),
  });
  expect(JSON.stringify(manifest)).not.toMatch(/非公開|token|balance|private/);
});

it('checks the source order and CSV independently, including missing and additional pages', async () => {
  const current = await make();
  expect(await compareChecksums(current, file(current))).toEqual({
    pages: 'same',
    csvMatches: true,
  });
  for (const [pages, firstDifference, elsewhere, savedOnly, currentOnly] of [
    [
      raw.slice().reverse(),
      1,
      [
        { current: 1, saved: 2 },
        { current: 2, saved: 1 },
      ],
      [],
      [],
    ],
    [raw.slice(0, 1), 2, [], [], [2]],
    [[...raw, '{}'], 3, [], [3], []],
    [[raw[0]!, raw[1]! + ' '], 2, [], [2], [2]],
  ] as const) {
    expect(await compareChecksums(current, file(await make([...pages])))).toEqual({
      pages: 'different',
      firstDifference,
      savedCount: pages.length,
      currentCount: 2,
      elsewhere,
      savedOnly,
      currentOnly,
      csvMatches: true,
    });
  }
  expect(await compareChecksums(current, file(await make(raw, csv.trim())))).toEqual({
    pages: 'same',
    csvMatches: false,
  });
  expect(await compareChecksums(current, file(await make(raw.slice(1), csv.trim())))).toEqual({
    pages: 'different',
    firstDifference: 1,
    savedCount: 1,
    currentCount: 2,
    elsewhere: [{ saved: 1, current: 2 }],
    savedOnly: [],
    currentOnly: [1],
    csvMatches: false,
  });
});

it('accepts a full 100-page download and bounds reads before decoding', async () => {
  const full = await make(Array<string>(100).fill('{}'));
  expect(await compareChecksums(full, file(full))).toEqual({ pages: 'same', csvMatches: true });
  const oversized = new File(['a'.repeat(32769)], 'private');
  const read = vi.spyOn(oversized, 'arrayBuffer');
  expect(await compareChecksums(full, oversized)).toBeNull();
  expect(read).not.toHaveBeenCalled();
});

it('rejects malformed, ambiguous, mixed-source and edited downloads', async () => {
  const current = await make();
  const one = current.pages[0]!;
  const text = JSON.stringify(current, null, 2);
  for (const input of [
    file(null),
    file({ ...current, extra: true }),
    file({ ...current, source: 'coinbase-advanced-fills' }),
    file({ ...current, version: 2 }),
    file({ ...current, pages: [] }),
    file({ ...current, pages: [null] }),
    file({ ...current, pages: [{ ...one, page: 2 }] }),
    file({ ...current, csv: { ...current.csv, bytes: 0 } }),
    file({ ...current, csv: { ...current.csv, sha256: 'x' } }),
    new File([text.replace('{', '{"version":1,')], 'private'),
    new File([new Uint8Array([0xff])], 'private'),
    new File(['\ufeff' + text], 'private'),
  ]) {
    expect(await compareChecksums(current, input)).toBeNull();
  }
});

it('keeps the preview available when browser hashing is unavailable', async () => {
  vi.stubGlobal('crypto', {});
  try {
    expect(await exchangeManifest('coinbase-advanced-fills', raw.map(bytes), csv)).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('accepts only the supported report types for standalone receipt lookup', async () => {
  const current = await make();
  for (const source of [
    'kraken-ledgers',
    'coinbase-advanced-fills',
    'bitflyer-executions',
    'robinhood-orders',
  ]) {
    const saved = { ...current, source };
    expect(await readExchangeManifest(file(saved))).toEqual(saved);
  }
  for (const source of ['kraken', 'unknown', null, ['kraken-ledgers']]) {
    expect(await readExchangeManifest(file({ ...current, source }))).toBeNull();
  }
});

it('keeps repeated Robinhood pages distinct even when the generated trades are identical', async () => {
  const original = ['\ufeff{"results":[]}', '{"results":[]}'];
  const report = await exchangeManifest('robinhood-orders', original.map(bytes), csv);
  if (!report) throw Error('Missing checksums');
  expect(report.pages[0]!.sha256).not.toBe(report.pages[1]!.sha256);
  const revised = await exchangeManifest('robinhood-orders', original.slice(0, 1).map(bytes), csv);
  expect(await compareChecksums(report, file(revised))).toEqual({
    pages: 'different',
    firstDifference: 2,
    savedCount: 1,
    currentCount: 2,
    elsewhere: [],
    savedOnly: [],
    currentOnly: [2],
    csvMatches: true,
  });
  expect(
    await compareChecksums(report, file({ ...report, source: 'bitflyer-executions' })),
  ).toBeNull();
  expect(await readExchangeManifest(file({ ...report, account_number: 'private' }))).toBeNull();
});

it('reserves same-position repeats before matching other copies in order', async () => {
  const saved = await make(['a', 'b', 'a', 'c', 'a', 'e', 'b', 'd']);
  const current = await make(['b', 'a', 'a', 'b', 'd', 'b', 'a', 'a', 'f']);
  const result = await compareChecksums(current, file(saved));
  expect(result).toEqual({
    pages: 'different',
    firstDifference: 1,
    savedCount: 8,
    currentCount: 9,
    csvMatches: true,
    elsewhere: [
      { current: 1, saved: 2 },
      { current: 2, saved: 1 },
      { current: 4, saved: 7 },
      { current: 5, saved: 8 },
      { current: 7, saved: 5 },
    ],
    savedOnly: [4, 6],
    currentOnly: [6, 8, 9],
  });
  expect(JSON.stringify(result)).not.toContain('sha256');
});
it('matches an inserted page without treating every later page as new', async () => {
  const saved = await make(['A', 'B', 'C']);
  const current = await make(['A', 'X', 'B', 'C']);
  expect(await compareChecksums(current, file(saved))).toEqual({
    pages: 'different',
    firstDifference: 2,
    currentCount: 4,
    savedCount: 3,
    csvMatches: true,
    elsewhere: [
      { current: 3, saved: 2 },
      { current: 4, saved: 3 },
    ],
    savedOnly: [],
    currentOnly: [2],
  });
});
it('orders unmatched positions numerically for 100 pages and requires both bytes and digest', async () => {
  const current = await make(Array<string>(100).fill('different'));
  const saved = await make(Array.from({ length: 100 }, (_, i) => String(i % 3)));
  saved.pages[0] = { ...current.pages[0]!, bytes: 1 };
  const positions = Array.from({ length: 100 }, (_, i) => i + 1);
  expect(await compareChecksums(current, file(saved))).toEqual({
    pages: 'different',
    firstDifference: 1,
    currentCount: 100,
    savedCount: 100,
    csvMatches: true,
    elsewhere: [],
    savedOnly: positions,
    currentOnly: positions,
  });
});
