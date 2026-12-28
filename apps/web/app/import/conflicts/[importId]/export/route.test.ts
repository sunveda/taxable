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

it('downloads the entire report under the signed-in user only', async () => {
  const content = 'issue,source_line,first_id_line,pair_member\r\nrepeated_id,6,2,fee\r\n';
  api.mockResolvedValueOnce(
    new Response(content, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="svdt-import-conflicts.csv"',
      },
    }),
  );
  const result = await download();
  expect(api.mock.calls[0]?.[0]).toBe(
    'http://warning-api.test/v1/users/owner/imports/saved/conflicts.csv',
  );
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(result.headers.get('content-disposition')).toContain('svdt-import-conflicts.csv');
  expect(result.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await result.text()).toBe(content);
});

it('refuses extra query parameters and invalid imports before contacting the API', async () => {
  expect((await download('?userId=other')).status).toBe(400);
  expect((await download('', '../other')).status).toBe(400);
  expect(api).not.toHaveBeenCalled();
});

it('does not forward an unrelated CSV or a private error body', async () => {
  api.mockResolvedValueOnce(
    new Response('other data', { headers: { 'Content-Type': 'text/csv' } }),
  );
  api.mockResolvedValueOnce(new Response('private error', { status: 404 }));
  for (const status of [502, 404]) {
    const result = await download();
    expect(result.status).toBe(status);
    expect(result.headers.has('content-disposition')).toBe(false);
    expect(await result.text()).toBe('Unable to download import conflicts.');
  }
});
