import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';

vi.mock('server-only', () => ({}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const id = 'a'.repeat(64);
const apiPath = '/v1/users/owner/calculations/' + id;
const download = (query = '') =>
  GET(new Request('http://localhost/report/saved/' + id + '/download' + query), {
    params: Promise.resolve({ id }),
  });
const fetchReport = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv('SVDT_API_URL', 'http://report-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  vi.stubGlobal('fetch', fetchReport);
});
afterEach(() => {
  fetchReport.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(['', '?verify=1'])(
  'preserves archived bytes and the download filename for query %s',
  async (query) => {
    const json = '{\n  "taxYear": 2025\n}\n';
    fetchReport.mockResolvedValue(new Response(json, { headers: { 'Content-Location': apiPath } }));
    const result = await download(query);
    expect(fetchReport).toHaveBeenCalledWith(
      'http://report-api.test' + apiPath + query,
      expect.anything(),
    );
    expect(result.status).toBe(200);
    expect(result.headers.get('Content-Disposition')).toContain('svdt-' + id + '.json');
    expect(await result.text()).toBe(json);
  },
);

it.each([
  [Response.json({ error: { code: 'invalid_saved_calculation' } }, { status: 409 }), 409],
  [new Response('{}'), 502],
  [new Response('{}', { headers: { 'Content-Location': apiPath + 'wrong' } }), 502],
] as const)(
  'withholds a download when the API cannot confirm the selected report',
  async (upstream, status) => {
    fetchReport.mockResolvedValue(upstream);
    const result = await download('?verify=1');
    expect(result.status).toBe(status);
    expect(result.headers.has('Content-Disposition')).toBe(false);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await result.text()).toContain('could not be verified');
  },
);

it.each(['?verify=', '?verify=0', '?verify=1&verify=1'])(
  'rejects invalid verification query %s before fetching',
  async (query) => {
    const result = await download(query);
    expect(result.status).toBe(400);
    expect(fetchReport).not.toHaveBeenCalled();
  },
);
