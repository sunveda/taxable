import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { compareChecksums, exchangeManifest, readExchangeManifest } from './exchange-manifest';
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
  for (const [pages, firstDifference] of [
    [raw.slice().reverse(), 1],
    [raw.slice(0, 1), 2],
    [[...raw, '{}'], 3],
    [[raw[0]!, raw[1]! + ' '], 2],
  ] as const) {
    expect(await compareChecksums(current, file(await make([...pages])))).toEqual({
      pages: 'different',
      firstDifference,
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
    csvMatches: true,
  });
  expect(
    await compareChecksums(report, file({ ...report, source: 'bitflyer-executions' })),
  ).toBeNull();
  expect(await readExchangeManifest(file({ ...report, account_number: 'private' }))).toBeNull();
});
