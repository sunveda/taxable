import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';

const usage =
  'Usage: pnpm --filter @svdt/api kraken:reconcile <account> <kraken-SHA256.csv> [--offset N] [--apply REVIEW_ID]';
async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { apply: { type: 'string' }, offset: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [account, file] = positionals;
  if (positionals.length !== 2 || !account || !file) throw new Error(usage);
  const sha256 = /^kraken-([a-f0-9]{64})\.csv$/.exec(basename(file))?.[1];
  if (!sha256) throw new Error('Select a content-addressed CSV produced by kraken:sync.');
  if (values.apply !== undefined && !/^[a-f0-9]{64}$/.test(values.apply))
    throw new Error('Supply the reviewId from the preview.');
  const { SVDT_API_URL: base, SVDT_API_KEY: key, SVDT_USER_ID: user } = process.env;
  if (!base || !key || !user)
    throw new Error('Set SVDT_API_URL, SVDT_API_KEY and SVDT_USER_ID for the Taxable API.');
  const url = new URL(base);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('Use HTTPS or a local loopback Taxable API.');
  url.pathname =
    url.pathname.replace(/\/$/, '') +
    '/v1/users/' +
    encodeURIComponent(user) +
    '/imports/kraken-reconciliation';
  url.search = new URLSearchParams({
    account,
    sha256,
    ...(values.apply ? { reviewId: values.apply } : {}),
    ...(values.offset !== undefined ? { offset: values.offset } : {}),
  }).toString();
  const handle = await open(file, 'r');
  let body: Uint8Array<ArrayBuffer>;
  try {
    if ((await handle.stat()).size > 4 * 1024 * 1024)
      throw new Error('The Taxable API accepts files up to 4 MiB.');
    body = new Uint8Array(await handle.readFile());
  } finally {
    await handle.close();
  }
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'text/csv' },
    body,
  });
  const result = (await response.json()) as { error?: { message?: string } };
  if (!response.ok)
    throw new Error(
      `Taxable HTTP ${response.status}: ${result.error?.message ?? 'Request failed'}`,
    );
  console.log(JSON.stringify(result, null, 2));
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Kraken reconciliation failed.');
  process.exitCode = 1;
});
