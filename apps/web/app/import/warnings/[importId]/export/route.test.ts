import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
vi.mock('server-only', () => ({}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));
const api = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv('SVDT_API_URL', 'http://warning-api.test');
  vi.stubEnv('SVDT_API_KEY', 'fixture');
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  api.mockReset();
});
const download = (query = '', importId = 'saved') =>
  GET(new Request('http://local/export' + query), { params: Promise.resolve({ importId }) });
it('forwards only the selected warning type under the current user', async () => {
  api.mockResolvedValueOnce(
    new Response('issue,source_line\r\nassumption,8\r\n', {
      headers: { 'X-Svdt-Warning-Code': 'assumption', 'Content-Type': 'text/csv; charset=utf-8' },
    }),
  );
  const result = await download('?code=assumption');
  expect(api.mock.calls[0]?.[0]).toBe(
    'http://warning-api.test/v1/users/owner/imports/saved/warnings.csv?code=assumption',
  );
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(result.headers.get('content-disposition')).toContain('import-warnings-assumption.csv');
  expect(await result.text()).toBe('issue,source_line\r\nassumption,8\r\n');
});
it.each([
  '?code=',
  '?code=x',
  '?code=unknown_type&code=assumption',
  '?page=1',
  '?code=assumption&offset=50',
])('rejects an ambiguous export %s', async (query) => {
  expect((await download(query)).status).toBe(400);
  expect(api).not.toHaveBeenCalled();
});
it.each([
  ['all', 'text/csv'],
  ['assumption', 'application/json'],
  ['', 'text/csv'],
])('does not forward unconfirmed data (%s, %s)', async (code, type) => {
  api.mockResolvedValueOnce(
    new Response('private', { headers: { 'X-Svdt-Warning-Code': code, 'Content-Type': type } }),
  );
  const result = await download('?code=assumption');
  expect(result.status).toBe(502);
  expect(result.headers.has('content-disposition')).toBe(false);
  expect(await result.text()).not.toContain('private');
});
it('keeps upstream failures out of downloads', async () => {
  api.mockRejectedValueOnce(new TypeError('private'));
  const result = await download();
  expect(result.status).toBe(503);
  expect(await result.text()).not.toContain('private');
});

it('requires the upstream CSV to confirm the exact line, even for older backends', async () => {
  for (const header of [undefined, '41', '42']) {
    api.mockResolvedValueOnce(
      new Response('issue,source_line\r\nassumption,42\r\n', {
        headers: {
          'X-Svdt-Warning-Code': 'assumption',
          'Content-Type': 'text/csv',
          ...(header && { 'X-Svdt-Warning-Line': header }),
        },
      }),
    );
    const result = await download('?line=42&code=assumption');
    expect(api.mock.calls.at(-1)?.[0]).toBe(
      'http://warning-api.test/v1/users/owner/imports/saved/warnings.csv?code=assumption&line=42',
    );
    if (header === '42') {
      expect(result.status).toBe(200);
      expect(result.headers.get('content-disposition')).toContain('assumption-line-42.csv');
    } else {
      expect(result.status).toBe(502);
      expect(await result.text()).not.toContain('assumption,42');
    }
  }
});
it.each(['?line=0', '?line=01', '?line=42&line=8', '?line=', '?line=2&unexpected=3'])(
  'rejects ambiguous line exports %s',
  async (query) => {
    expect((await download(query)).status).toBe(400);
    expect(api).not.toHaveBeenCalled();
  },
);
