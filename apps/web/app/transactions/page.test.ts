import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api-types';
import Transactions from './page';

const { listEvents } = vi.hoisted(() => ({ listEvents: vi.fn() }));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ listEvents }) }));
vi.mock('../../lib/session', () => ({
  getSession: async () => ({
    userId: 'owner',
    lang: 'en',
    jurisdiction: 'us',
    timeZone: 'America/Los_Angeles',
  }),
}));

it('returns from an empty later page to the first page of the same selection', async () => {
  const params = { account: 'A & B', kind: 'income' };
  const render = async (searchParams: Record<string, string>) =>
    renderToStaticMarkup(await Transactions({ searchParams: Promise.resolve(searchParams) }));

  listEvents.mockResolvedValue({ data: [], nextCursor: null, total: 2 });
  const later = await render({ ...params, cursor: 'saved-page' });
  expect(later).toContain('There are no transactions on this page.');
  expect(later).toMatch(
    /href="\/transactions\?account=A\+%26\+B&amp;kind=income"[^>]*>Back to first page</,
  );
  expect(later).toContain('Showing 0 of 2 matching transactions.');
  expect(later).not.toContain('Show more');

  listEvents.mockResolvedValue({ data: [], nextCursor: null, total: 0 });
  const first = await render(params);
  expect(first).toContain('No matching transactions on this page.');
  expect(first).not.toContain('Back to first page');
});

it('recovers an unreadable page link with the original filters', async () => {
  listEvents.mockRejectedValueOnce(new ApiError(400, 'invalid_request', 'Bad cursor'));
  const html = renderToStaticMarkup(
    await Transactions({
      searchParams: Promise.resolve({
        cursor: 'unreadable',
        account: 'wallet',
        kind: 'income',
      }),
    }),
  );
  expect(html).toContain('This transaction page link is invalid.');
  expect(html).toMatch(
    /href="\/transactions\?account=wallet&amp;kind=income"[^>]*>Back to first page</,
  );
  expect(html).not.toContain('Showing 0');
  expect(html).not.toContain('There are no transactions');
});

it.each([
  new ApiError(503, 'unavailable', 'Service unavailable'),
  new ApiError(400, 'invalid_request', 'Invalid account'),
  new ApiError(404, 'not_found', 'No such user'),
])('preserves other backend errors on a later page', async (error) => {
  listEvents.mockRejectedValueOnce(error);
  await expect(
    Transactions({ searchParams: Promise.resolve({ cursor: 'saved-page' }) }),
  ).rejects.toBe(error);
});

it('dates a year-boundary transaction in the workspace time zone', async () => {
  listEvents.mockResolvedValueOnce({
    data: [
      {
        id: 'year-boundary',
        occurredAt: '2026-01-01T07:30:00Z',
        accountName: 'wallet',
        event: { kind: 'external_deposit', received: { asset: 'BTC', quantity: '1' } },
      },
    ],
    nextCursor: null,
  });
  const html = renderToStaticMarkup(await Transactions({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Dec 31, 2025');
});

it('returns from an event to the selected transaction wallet', async () => {
  listEvents.mockResolvedValueOnce({ data: [], nextCursor: null });
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ eventId: 'sale', wallet: 'A & B' }) }),
  );
  expect(html).toMatch(
    /href="\/transactions\?wallet=A\+%26\+B"[^>]*>Back to filtered transactions</,
  );
});
