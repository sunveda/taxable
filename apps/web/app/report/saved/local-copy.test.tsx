import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalCopy, compareLocalCopy } from './local-copy';
import { t } from '../../../lib/i18n';

const id = 'a'.repeat(64);
const original = '{"通貨":"円","amount":"1.01"}\n';

function reference(body = original, status = 200, type = 'application/json') {
  const fetch = vi.fn(
    async () => new Response(body, { status, headers: { 'Content-Type': type } }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => vi.unstubAllGlobals());

it('does not fetch a report when rendering a localized file picker', () => {
  const get = reference();
  for (const lang of ['en', 'ja'] as const) {
    const messages = t(lang).report.localCopy;
    const html = renderToStaticMarkup(<LocalCopy id={id} messages={messages} />);
    expect(html).toContain(messages.title);
    expect(html).toContain('type="file"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('<form');
  }
  expect(get).not.toHaveBeenCalled();
});

it('only requests the verified report without sending any file data', async () => {
  const get = reference(original, 200, 'application/json; charset=utf-8');
  const signal = new AbortController().signal;
  expect(await compareLocalCopy(id, new File([original], 'private.json'), signal)).toBe(true);
  expect(get).toHaveBeenCalledExactlyOnceWith('/report/saved/' + id + '/download?verify=1', {
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
});

it.each([original.trim(), original.replace('1.01', '1.00'), '\uFEFF' + original, original + ' '])(
  'checks the exact original bytes',
  async (changed) => {
    reference();
    expect(await compareLocalCopy(id, new Blob([changed]), new AbortController().signal)).toBe(
      false,
    );
  },
);

it('does not load a mismatched file into memory', async () => {
  reference();
  const local = new Blob(['x']);
  const read = vi.spyOn(local, 'arrayBuffer');
  expect(await compareLocalCopy(id, local, new AbortController().signal)).toBe(false);
  expect(read).not.toHaveBeenCalled();
});

it('rejects a missing reference, verification failure, partial or non-JSON response', async () => {
  for (const [status, type, body] of [
    [502, 'application/json', original],
    [200, 'text/html', original],
    [206, 'application/json', original],
    [200, 'application/json', ''],
  ] as const) {
    reference(body, status, type);
    await expect(
      compareLocalCopy(id, new Blob([body]), new AbortController().signal),
    ).rejects.toThrow();
  }
});

it('rejects malformed IDs before any request', async () => {
  const get = reference();
  await expect(
    compareLocalCopy('../bad', new Blob(), new AbortController().signal),
  ).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});
