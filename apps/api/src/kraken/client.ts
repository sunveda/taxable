import { createHash, createHmac } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

type Endpoint = 'GetApiKeyInfo' | 'Ledgers';
const retryableStatuses = new Set([408, 429, 500, 502, 503, 504]);
const envelope = z.object({ error: z.array(z.string()), result: z.unknown().optional() });

/** Credentials are used only by this local process. Never log the key information response. */
export function krakenClient(
  key: string,
  secret: string,
  {
    send = fetch,
    wait = sleep,
    now = Date.now,
  }: { send?: typeof fetch; wait?: (ms: number) => Promise<void>; now?: () => number } = {},
) {
  let nonce = 0;
  let nextRequestAt = 0;
  return async (endpoint: Endpoint, fields: Record<string, string | number | boolean> = {}) => {
    const path = '/0/private/' + endpoint;
    for (let attempt = 0; ; attempt++) {
      const delay = nextRequestAt - now();
      if (delay > 0) await wait(delay);
      nonce = Math.max(now(), nonce + 1);
      const body = JSON.stringify({ ...fields, nonce });
      const digest = createHash('sha256')
        .update(String(nonce) + body)
        .digest();
      const signature = createHmac('sha512', Buffer.from(secret, 'base64'))
        .update(path)
        .update(digest)
        .digest('base64');
      // A ledger call costs two counter units. Allow even the Starter tier to recover.
      nextRequestAt = now() + 6500;
      const response = await send('https://api.kraken.com' + path, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        body,
        headers: { 'content-type': 'application/json', 'API-Key': key, 'API-Sign': signature },
      });
      let retryAt = 0;
      if (retryableStatuses.has(response.status)) {
        await response.body?.cancel();
        const header = response.headers.get('retry-after');
        if (header)
          retryAt = /^\d+$/.test(header) ? now() + Number(header) * 1000 : Date.parse(header);
      } else {
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`Kraken returned HTTP ${response.status} for ${endpoint}.`);
        }
        const raw = Buffer.from(await response.arrayBuffer());
        const { error, result } = envelope.parse(JSON.parse(raw.toString('utf8')));
        if (error.length === 0) return { raw, result };
        for (const message of error) {
          const throttled = /^EService:\s*Throttled:\s*(\d+)$/.exec(message);
          if (throttled) retryAt = Math.max(retryAt, Number(throttled[1]) * 1000);
          else if (message !== 'EAPI:Rate limit exceeded')
            throw new Error(
              `Kraken rejected ${endpoint}. Check the key, nonce and account restrictions.`,
            );
        }
      }
      if (attempt >= 3 || retryAt - now() > 120_000)
        throw new Error('Kraken is temporarily unavailable or throttled. Retry the sync later.');
      nextRequestAt = Math.max(nextRequestAt, retryAt || 0, now() + 8000 * 2 ** attempt);
    }
  };
}

export type KrakenClient = ReturnType<typeof krakenClient>;
