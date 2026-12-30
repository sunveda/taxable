import { afterEach, expect, it, vi } from 'vitest';
import { getBackend } from '../../../lib/backend';
import { GET } from './route';

vi.mock('server-only', () => ({}));
vi.mock('../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('rejects ambiguous transaction downloads and discards older server responses', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const root = 'http://web.test/transactions/export?account=desk&eventId=';
  for (const invalid of ['', '%20', '%00', 'first&eventId=second']) {
    expect((await GET(new Request(root + invalid))).status).toBe(400);
  }
  expect(request).not.toHaveBeenCalled();
  for (const format of ['csv', 'json']) {
    const url = root + 'abc%2B%26%23&format=' + format;
    request.mockResolvedValueOnce(new Response('unrelated entries'));
    const refused = await GET(new Request(url));
    expect(refused.status).toBe(502);
    expect(await refused.text()).not.toContain('unrelated entries');
    request.mockResolvedValueOnce(
      new Response('one row', { headers: { 'X-Svdt-Event-Filter': 'applied' } }),
    );
    const selected = await GET(new Request(url));
    expect(await selected.text()).toBe('one row');
    const upstream = new URL(String(request.mock.calls.at(-1)?.[0]));
    expect(upstream.pathname).toMatch(/ledger-export\/selection$/);
    expect(upstream.searchParams.get('eventId')).toBe('abc+&#');
    expect(upstream.searchParams.get('account')).toBe('desk');
  }
});

it('keeps an older API from exposing unrelated rows or totals for a wallet selection', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const fetchLedger = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchLedger);
  fetchLedger.mockResolvedValueOnce(
    Response.json({
      total: 40,
      nextCursor: 'older-page',
      data: [
        {
          id: 'incoming',
          accountName: 'file',
          event: { kind: 'transfer', fromAccountId: 'other', toAccountId: 'desk' },
        },
        { id: 'unrelated', accountName: 'desk', event: { kind: 'income', accountId: 'other' } },
      ],
    }),
  );
  const page = await getBackend().listEvents('owner', {
    wallet: 'desk',
    limit: 2,
    includeTotal: true,
  });
  expect(page.data.map((row) => row.id)).toEqual(['incoming']);
  expect(page.nextCursor).toBe('older-page');
  expect(page.total).toBeUndefined();
  fetchLedger.mockResolvedValueOnce(new Response('unrelated entries'));
  const file = await GET(
    new Request('http://web.test/transactions/export?format=csv&wallet=desk&account=file'),
  );
  expect(file.status).toBe(502);
  expect(file.headers.has('Content-Disposition')).toBe(false);
  expect(await file.text()).not.toContain('unrelated entries');
});

it('rejects ambiguous asset requests before contacting the API', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  for (const asset of ['', '%20', '%00', 'BTC&asset=ETH']) {
    const file = await GET(new Request('http://web.test/transactions/export?asset=' + asset));
    expect(file.status).toBe(400);
  }
  expect(request).not.toHaveBeenCalled();
});

it('requires the API to acknowledge the asset for both pages and files', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const list = () => getBackend().listEvents('owner', { limit: 1, asset: 'fiat:USD' });
  request.mockResolvedValueOnce(Response.json({ data: [], total: 9, nextCursor: null }));
  await expect(list()).rejects.toMatchObject({ code: 'unsupported_filter' });
  const url = 'http://web.test/transactions/export?format=csv&asset=fiat%3AUSD';
  request.mockResolvedValueOnce(new Response('all rows'));
  expect((await GET(new Request(url))).status).toBe(502);
  const headers = { 'X-Svdt-Asset-Filter': 'applied' };
  request.mockResolvedValueOnce(new Response('filtered rows', { headers }));
  const file = await GET(new Request(url));
  expect(String(request.mock.calls.at(-1)?.[0])).toContain(
    '/ledger-export/selection?format=csv&asset=fiat%3AUSD',
  );
  expect(await file.text()).toBe('filtered rows');
  expect(file.headers.get('Content-Disposition')).toContain('transactions-selection.csv');
  request.mockResolvedValueOnce(
    Response.json({ data: [], total: 0, nextCursor: null }, { headers }),
  );
  expect((await list()).total).toBe(0);
});

it('requires confirmation of the lower bound independently on lists and downloads', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const path =
    'http://web.test/transactions/export?format=csv&throughYear=2025&timeZone=UTC&fromYear=';
  for (const q of ['', '2008', '2026', '2025&fromYear=2024']) {
    expect((await GET(new Request(path + q))).status).toBe(400);
  }
  expect((await GET(new Request('http://web.test/transactions/export?fromYear=2025'))).status).toBe(
    400,
  );
  expect(request).not.toHaveBeenCalled();
  const headers = { 'X-Svdt-Through-Year-Filter': 'applied' };
  const filters = { fromYear: '2024', throughYear: '2025', timeZone: 'UTC', limit: 2 };
  request.mockResolvedValueOnce(new Response('includes old transactions', { headers }));
  const refused = await GET(new Request(path + '2024'));
  expect(refused.status).toBe(502);
  expect(await refused.text()).not.toContain('old transactions');
  request.mockResolvedValueOnce(Response.json({ total: 500, data: [] }, { headers }));
  await expect(getBackend().listEvents('owner', filters)).rejects.toMatchObject({
    code: 'unsupported_filter',
  });
  const both = { ...headers, 'X-Svdt-From-Year-Filter': 'applied' };
  request.mockResolvedValueOnce(new Response('selected rows', { headers: both }));
  expect(await (await GET(new Request(path + '2024'))).text()).toBe('selected rows');
  request.mockResolvedValueOnce(
    Response.json(
      {
        data: [
          { id: 'old', event: { timestamp: '2023-12-31T23:59:59Z' } },
          { id: 'first', event: { timestamp: '2024-01-01T00:00:00Z' } },
        ],
        nextCursor: null,
      },
      { headers: both },
    ),
  );
  expect(await getBackend().listEvents('owner', filters)).toMatchObject({
    data: [{ id: 'first' }],
  });
  for (const [url] of request.mock.calls) {
    const q = new URL(String(url)).searchParams;
    expect(q.getAll('fromYear')).toEqual(['2024']);
    expect(q.get('throughYear')).toBe('2025');
  }
});

it('never broadens an incomplete or ignored cutoff to an all-years export', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const path = 'http://web.test/transactions/export?format=json&asset=BTC&';
  const period = 'throughYear=2025&timeZone=UTC';
  for (const q of [
    'throughYear=2025',
    'timeZone=UTC',
    period + '&throughYear=2024',
    period + '&timeZone=UTC',
    'throughYear=2025&timeZone=Unknown',
  ]) {
    expect((await GET(new Request(path + q))).status).toBe(400);
  }
  expect(request).not.toHaveBeenCalled();
  const headers = { 'X-Svdt-Asset-Filter': 'applied' };
  request.mockResolvedValueOnce(new Response('all years', { headers }));
  expect((await GET(new Request(path + period))).status).toBe(502);
  request.mockResolvedValueOnce(
    Response.json({ data: [], total: 6, nextCursor: null }, { headers }),
  );
  await expect(
    getBackend().listEvents('owner', {
      asset: 'BTC',
      throughYear: '2025',
      timeZone: 'UTC',
      limit: 1,
    }),
  ).rejects.toMatchObject({ code: 'unsupported_filter' });
  request.mockResolvedValueOnce(
    Response.json(
      { events: [] },
      { headers: { ...headers, 'X-Svdt-Through-Year-Filter': 'applied' } },
    ),
  );
  const file = await GET(new Request(path + period));
  expect(file.status).toBe(200);
  expect(String(request.mock.calls.at(-1)?.[0])).toContain(
    'ledger-export/selection?format=json&asset=BTC&' + period,
  );
});

it('requires one valid receipt and an explicit API acknowledgement on pages and downloads', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  const importId = '6b81c2e4-58a8-4b82-8ec9-006660ed90d5';
  const path = 'http://web.test/transactions/export?format=json&importId=';
  for (const invalid of [
    '',
    '%20',
    'demo-import',
    'imp-' + importId,
    importId + '&importId=' + importId,
  ]) {
    expect((await GET(new Request(path + invalid))).status).toBe(400);
  }
  expect(request).not.toHaveBeenCalled();
  const list = () => getBackend().listEvents('owner', { limit: 1, importId });
  request.mockResolvedValueOnce(Response.json({ data: [], total: 5, nextCursor: null }));
  await expect(list()).rejects.toMatchObject({ code: 'unsupported_filter' });
  request.mockResolvedValueOnce(new Response('entire ledger'));
  const refused = await GET(new Request(path + importId));
  expect(refused.status).toBe(502);
  expect(refused.headers.has('Content-Disposition')).toBe(false);
  expect(await refused.text()).not.toContain('entire ledger');
  const headers = { 'X-Svdt-Import-Filter': 'applied' };
  request.mockResolvedValueOnce(
    Response.json({ data: [{ importId }, { importId: 'other' }], nextCursor: null }, { headers }),
  );
  expect((await list()).data).toEqual([{ importId }]);
  expect(String(request.mock.calls.at(-1)?.[0])).toContain('/events?limit=1&importId=' + importId);
  request.mockResolvedValueOnce(new Response('selection', { headers }));
  const file = await GET(new Request(path + importId.toUpperCase()));
  expect(await file.text()).toBe('selection');
  expect(String(request.mock.calls.at(-1)?.[0])).toContain(
    '/ledger-export/selection?format=json&importId=' + importId,
  );
});

it('requests the source CSV only for an explicit transaction detail lookup', async () => {
  vi.stubEnv('SVDT_API_URL', 'http://ledger-api.test');
  vi.stubEnv('SVDT_API_KEY', 'test');
  const request = vi.fn(async (_url: string) => Response.json({ data: [], nextCursor: null }));
  vi.stubGlobal('fetch', request);
  const eventId = 'deposit&includeSourceRows=true';
  const backend = getBackend();
  for (const [query, expected] of [
    [{ eventId }, null],
    [{ eventId, includeSourceRows: true }, 'true'],
    [{ includeSourceRows: true }, null],
  ] as const) {
    await backend.listEvents('owner', { limit: 1, ...query });
    const url = new URL(request.mock.lastCall![0]);
    expect(url.searchParams.get('includeSourceRows')).toBe(expected);
    expect(url.searchParams.get('eventId')).toBe('eventId' in query ? eventId : null);
  }
});
