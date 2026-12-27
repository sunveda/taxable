import {
  solanaHistory,
  validSolanaAddress,
  type SolanaError,
  type SolanaHistory,
} from '@svdt/importers/solana';
import { maxImportBytes } from './upload-limits';

// Full getGenesisHash response, not the shorter CAIP-2 identifier.
// https://solana.com/developers/docs/payments/agentic-payments/x402
const genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const size = 1000;
type Method = 'getGenesisHash' | 'getSignaturesForAddress' | 'getTransaction';
type Request = { id: number; method: Method; params: unknown[] };
type Failure = 'denied' | 'limited' | 'unavailable' | 'incomplete' | 'oversize' | 'empty';
export type LookupError = SolanaError | { error: Failure };
type Interruption = 'limited' | 'unavailable';
export type LookupHistory = SolanaHistory & { archive?: string; interruption?: Interruption };
export type Progress = { progress: number; total: number };
// One response per call. Preserve original number tokens across the transport.
export type SolanaProvider = (message: Request, remaining: number) => Promise<string>;

class FailureResponse {
  constructor(readonly error: Failure) {}
}
class TransportInterruption extends FailureResponse {
  constructor(override readonly error: Interruption) {
    super(error);
  }
}
function fail(error: Failure): never {
  throw new FailureResponse(error);
}

export function publicMainnet(request: typeof fetch = fetch): SolanaProvider {
  let next = 0;
  return async (message, remaining) => {
    const delay = next - Date.now();
    if (delay > 0) await new Promise<void>((done) => setTimeout(done, delay));
    next = Date.now() + 350;
    const response = await request('https://api.mainnet.solana.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new TransportInterruption('unavailable');
    });
    if (response.status === 403 || response.status === 401) fail('denied');
    if (response.status === 429) throw new TransportInterruption('limited');
    if (response.status >= 500) throw new TransportInterruption('unavailable');
    if (response.status !== 200 || !response.body) fail('unavailable');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw new TransportInterruption('unavailable');
        });
        if (done) return text + decoder.decode();
        remaining -= value.length;
        if (remaining < 0) fail('oversize');
        text += decoder.decode(value, { stream: true });
      }
    } catch (e) {
      void reader.cancel().catch(() => {});
      throw e;
    }
  };
}

export async function lookupSolana(
  owner: string,
  report: (p: Progress) => void,
  provider: SolanaProvider = publicMainnet(),
): Promise<LookupHistory | LookupError> {
  const address = owner.trim();
  if (!validSolanaAddress(address)) return { error: 'address' };
  let sequence = 0;
  async function read(method: Method, params: unknown[], limit: number) {
    if (limit <= 0) fail('oversize');
    const id = ++sequence;
    const text = await provider({ id, method, params }, limit);
    const length = new TextEncoder().encode(text).length;
    if (length > limit) fail('oversize');
    let response: unknown;
    try {
      response = JSON.parse(text);
    } catch {
      return fail('incomplete');
    }
    if (
      !response ||
      typeof response !== 'object' ||
      !('jsonrpc' in response) ||
      response.jsonrpc !== '2.0' ||
      !('id' in response) ||
      response.id !== id ||
      'error' in response ||
      !('result' in response) ||
      response.result == null
    )
      fail('incomplete');
    return { text, length, result: response.result };
  }
  try {
    if ((await read('getGenesisHash', [], 4096)).result !== genesis) return { error: 'network' };
    const list = () =>
      read(
        'getSignaturesForAddress',
        [address, { limit: size, commitment: 'finalized' }],
        maxImportBytes - 2,
      );
    const first = await list();
    if (Array.isArray(first.result) && !first.result.length) return { error: 'empty' };
    const index = solanaHistory(address, [first.text]);
    if ('error' in index) return index;
    const coverage = index.coverage;
    if (!coverage || coverage.duplicates || index.entries.length) fail('incomplete');
    const oldest = coverage.total === size ? coverage.missing.at(-1)!.signature : undefined;
    async function checkBoundary() {
      if (!oldest) return;
      const tail = await read(
        'getSignaturesForAddress',
        [address, { limit: 1, commitment: 'finalized', before: oldest }],
        16384,
      );
      if (!Array.isArray(tail.result)) fail('incomplete');
      if (tail.result.length) fail('oversize');
    }
    await checkBoundary();
    const replies = [first.text];
    let remaining = maxImportBytes - 2 - first.length;
    report({ progress: 0, total: coverage.total });
    for (const { signature, id } of coverage.missing) {
      let reply;
      try {
        reply = await read(
          'getTransaction',
          [
            signature,
            { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 },
          ],
          remaining - 1,
        );
      } catch (error) {
        if (!(error instanceof TransportInterruption) || replies.length === 1) throw error;
        // Check the whole prefix against the listing. It was never rechecked
        // online, so expose only the missing requests and the raw archive.
        const archive = '[' + replies.join(',') + ']';
        const partial = solanaHistory(address, [archive]);
        if ('error' in partial) return partial;
        if (!partial.coverage?.missing.length) fail('incomplete');
        return { ...index, coverage: partial.coverage, archive, interruption: error.error };
      }
      // Stop on a missing, swapped or unrelated reply before requesting more.
      const single = solanaHistory(address, [reply.text]);
      if ('error' in single) return single;
      if (single.entries.length !== 1 || single.entries[0]?.signature !== signature)
        fail('incomplete');
      remaining -= reply.length + 1;
      replies.push(reply.text);
      report({ progress: id, total: coverage.total });
    }
    const archive = '[' + replies.join(',') + ']';
    const history = solanaHistory(address, [archive]);
    if ('error' in history) return history;
    if (!history.coverage || history.coverage.missing.length) fail('incomplete');
    // Check the same finalized list again after a potentially long lookup.
    const last = await list();
    const check = solanaHistory(address, [first.text, last.text]);
    if ('error' in check || JSON.stringify(first.result) !== JSON.stringify(last.result))
      fail('incomplete');
    // The first thousand signatures can stay identical as older records appear.
    await checkBoundary();
    return { ...history, archive };
  } catch (error) {
    return { error: error instanceof FailureResponse ? error.error : 'unavailable' };
  }
}
