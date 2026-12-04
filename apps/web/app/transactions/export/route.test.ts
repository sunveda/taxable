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
