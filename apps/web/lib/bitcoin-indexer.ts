import { zipSync } from 'fflate';
import { base58, bech32, bech32m } from '@scure/base';
import { bitcoinAddress } from '@svdt/importers/bitcoin';
import { maxImportBytes } from './upload-limits';

export type LookupFailure =
  'invalidWallet' | 'network' | 'limited' | 'incomplete' | 'oversize' | 'cancelled';
class LookupError {
  constructor(readonly error: LookupFailure) {}
}
function fail(reason: LookupFailure): never {
  throw new LookupError(reason);
}

export interface BitcoinIndexer {
  summary(owner: string, signal: AbortSignal): Promise<number>;
  page(
    owner: string,
    cursor: string | undefined,
    remaining: number,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
}
export interface LookupProgress {
  current: number;
  total: number;
  pages: number;
}
export function archivePages(pages: Uint8Array[]) {
  const entries = Object.fromEntries(
    pages.map((bytes, i) => ['page-' + String(i + 1).padStart(3, '0') + '.json', bytes]),
  );
  return new Blob([new Uint8Array(zipSync(entries, { level: 0 }))], { type: 'application/zip' });
}
export interface BitcoinSource {
  pages: string[];
  raw: Uint8Array[];
}

// Validate the whole list before any network access. No key derivation or ownership checks.
async function valid(owner: string) {
  try {
    if (owner.startsWith('bc1')) {
      const taproot = owner.startsWith('bc1p');
      const codec = taproot ? bech32m : bech32;
      const { prefix, words } = codec.decode(owner);
      const size = codec.fromWords(words.slice(1)).length;
      return (
        prefix === 'bc' &&
        (taproot ? words[0] === 1 && size === 32 : words[0] === 0 && (size === 20 || size === 32))
      );
    }
    const bytes = base58.decode(owner);
    if (bytes.length !== 25 || (bytes[0] !== 0 && bytes[0] !== 5)) return false;
    const first = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes.subarray(0, 21)));
    const check = new Uint8Array(await crypto.subtle.digest('SHA-256', first));
    return bytes.slice(21).every((b, i) => b === check[i]);
  } catch {
    return false;
  }
}
async function wallet(text: string) {
  const owners = new Set<string>();
  for (const token of text.trim().split(/\s+/)) {
    const owner = bitcoinAddress(token);
    if (!owner) fail('invalidWallet');
    owners.add(owner);
    if (owners.size > 20) fail('invalidWallet');
  }
  for (const owner of owners) if (!(await valid(owner))) fail('invalidWallet');
  return [...owners];
}
function parse(bytes: Uint8Array) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(text);
    return { value, text };
  } catch {
    return fail('incomplete');
  }
}
function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
function pageIds(value: unknown, owner: string) {
  if (!Array.isArray(value) || value.length > 25) fail('incomplete');
  return value.map((tx: unknown) => {
    const id = field(tx, 'txid');
    const inputs = field(tx, 'vin'),
      outputs = field(tx, 'vout');
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{64}$/.test(id) ||
      field(field(tx, 'status'), 'confirmed') !== true ||
      !Array.isArray(inputs) ||
      !Array.isArray(outputs) ||
      (!outputs.some((o) => field(o, 'scriptpubkey_address') === owner) &&
        !inputs.some((i) => field(field(i, 'prevout'), 'scriptpubkey_address') === owner))
    )
      fail('incomplete');
    return id;
  });
}

export async function lookupBitcoin(
  text: string,
  signal: AbortSignal,
  progress: (p: LookupProgress) => void,
  source: BitcoinIndexer = blockstream(),
): Promise<BitcoinSource | { error: LookupFailure }> {
  try {
    const owners = await wallet(text);
    const pages: string[] = [],
      raw: Uint8Array[] = [];
    let remaining = maxImportBytes;
    for (const [index, owner] of owners.entries()) {
      signal.throwIfAborted();
      const report = () =>
        progress({ current: index + 1, total: owners.length, pages: pages.length });
      report();
      const expected = await source.summary(owner, signal);
      if (expected > (100 - pages.length) * 25) fail('oversize');
      const seen = new Set<string>();
      let cursor: string | undefined;
      while (seen.size < expected) {
        signal.throwIfAborted();
        if (pages.length >= 100 || remaining <= 0) fail('oversize');
        const bytes = await source.page(owner, cursor, remaining, signal);
        signal.throwIfAborted();
        remaining -= bytes.length;
        if (remaining < 0) fail('oversize');
        const page = parse(bytes);
        const ids = pageIds(page.value, owner);
        if (ids.length !== Math.min(25, expected - seen.size)) fail('incomplete');
        for (const id of ids) {
          if (seen.has(id)) fail('incomplete');
          seen.add(id);
        }
        cursor = ids.at(-1);
        pages.push(page.text);
        raw.push(bytes);
        report();
      }
      signal.throwIfAborted();
      if ((await source.summary(owner, signal)) !== expected) fail('incomplete');
    }
    signal.throwIfAborted();
    return { pages, raw };
  } catch (error) {
    return {
      error: signal.aborted ? 'cancelled' : error instanceof LookupError ? error.error : 'network',
    };
  }
}

async function bounded(response: Response, limit: number) {
  if (response.status === 429) fail('limited');
  if (response.status !== 200 || !response.body) fail('network');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      fail('oversize');
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export function blockstream(request: typeof fetch = fetch): BitcoinIndexer {
  let next = 0;
  async function read(path: string, limit: number, signal: AbortSignal) {
    const delay = next - Date.now();
    if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    signal.throwIfAborted();
    next = Date.now() + 500;
    const timeout = AbortSignal.timeout(15000);
    const response = await request('https://blockstream.info/api/address/' + path, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.any([timeout, signal]),
    });
    return bounded(response, limit);
  }
  return {
    async summary(owner, signal) {
      const { value } = parse(await read(owner, 16384, signal));
      const count = field(field(value, 'chain_stats'), 'tx_count');
      if (
        field(value, 'address') !== owner ||
        typeof count !== 'number' ||
        !Number.isSafeInteger(count) ||
        count < 0
      )
        fail('incomplete');
      return count;
    },
    page: (owner, cursor, remaining, signal) =>
      read(owner + '/txs/chain' + (cursor ? '/' + cursor : ''), remaining, signal),
  };
}
