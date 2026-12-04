import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import Transactions from './page';

const { listEvents } = vi.hoisted(() => ({ listEvents: vi.fn() }));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ listEvents }) }));
vi.mock('../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en', jurisdiction: 'us' }),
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
