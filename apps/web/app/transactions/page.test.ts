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
    taxYear: 2025,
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
  expect(listEvents.mock.lastCall?.[1]).toMatchObject({ eventId: 'sale', includeSourceRows: true });
  expect(html).toMatch(
    /href="\/transactions\?wallet=A\+%26\+B"[^>]*>Back to filtered transactions</,
  );
});

it('keeps a qualified asset ID across listing, full selection downloads and pagination', async () => {
  listEvents.mockResolvedValueOnce({ data: [], nextCursor: 'later', total: 4 });
  const html = renderToStaticMarkup(
    await Transactions({
      searchParams: Promise.resolve({
        asset: ' eip155:1/erc20:0xAbC ',
        wallet: 'hot',
        cursor: 'earlier',
      }),
    }),
  );
  expect(listEvents).toHaveBeenLastCalledWith(
    'owner',
    expect.objectContaining({ asset: 'eip155:1/erc20:0xAbC', wallet: 'hot', includeTotal: true }),
  );
  const filter = 'wallet=hot&amp;asset=eip155%3A1%2Ferc20%3A0xAbC';
  for (const format of ['json', 'csv'])
    expect(html).toContain('/transactions/export?format=' + format + '&amp;' + filter + '"');
  expect(html).toContain('/transactions?' + filter + '&amp;cursor=later');
  expect(html).not.toContain('ledger-export-v1.schema.json');
});

it('offers a return link without downloads when the server ignores asset selection', async () => {
  listEvents.mockRejectedValueOnce(new ApiError(502, 'unsupported_filter', 'Unsupported'));
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ asset: 'BTC' }) }),
  );
  expect(html).toContain('does not yet support filtering by asset');
  expect(html).toContain('href="/transactions"');
  expect(html).not.toContain('/transactions/export');
});

it('preserves the linked cutoff and its local display time across workspace changes', async () => {
  listEvents.mockResolvedValueOnce({
    data: [
      {
        id: 'last',
        accountName: 'wallet',
        occurredAt: '2024-12-30T23:30:00Z',
        event: { kind: 'external_deposit', received: { asset: 'BTC', quantity: '1' } },
      },
    ],
    nextCursor: 'more',
    total: 3,
  });
  const period = { throughYear: '2024', timeZone: 'Asia/Tokyo' };
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ asset: 'BTC', ...period }) }),
  );
  expect(listEvents).toHaveBeenLastCalledWith(
    'owner',
    expect.objectContaining({ ...period, includeTotal: true }),
  );
  expect(html).toContain('Through December 31, 2024 (Asia/Tokyo)');
  expect(html).toContain('Dec 31, 2024');
  const filter = 'asset=BTC&amp;throughYear=2024&amp;timeZone=Asia%2FTokyo';
  for (const format of ['csv', 'json'])
    expect(html).toContain('/transactions/export?format=' + format + '&amp;' + filter);
  expect(html).toContain('/transactions?' + filter + '&amp;cursor=more');
  expect(html).toContain('/transactions?' + filter + '&amp;eventId=last');
  expect(html).toMatch(/href="\/transactions\?asset=BTC"[^>]*>Show all years</);
  expect(html).toContain('name="throughYear" value="2024"');
});
it('keeps an inclusive range across filtering, detail, pagination and both exports', async () => {
  const filters = { wallet: 'desk', fromYear: '2023', throughYear: '2024', timeZone: 'Asia/Tokyo' };
  const row = {
    id: 'one',
    accountName: 'src',
    occurredAt: '2023-01-01T00:00:00Z',
    event: { kind: 'fee', fee: { asset: 'BTC', quantity: '1' } },
  };
  listEvents.mockResolvedValueOnce({ data: [row], total: 3, nextCursor: 'after' });
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ ...filters, cursor: 'before' }) }),
  );
  expect(listEvents).toHaveBeenLastCalledWith(
    'owner',
    expect.objectContaining({ ...filters, includeTotal: true, cursor: 'before' }),
  );
  const query = 'wallet=desk&amp;fromYear=2023&amp;throughYear=2024&amp;timeZone=Asia%2FTokyo';
  expect(html).toContain('2023–2024 (Asia/Tokyo)');
  expect(html).toContain('name="fromYear" value="2023"');
  expect(html).toContain(query + '&amp;cursor=before&amp;eventId=one');
  expect(html).toContain(query + '&amp;cursor=after');
  for (const format of ['csv', 'json'])
    expect(html).toContain('format=' + format + '&amp;' + query + '"');
  expect(html).toContain(
    'href="/transactions?wallet=desk&amp;throughYear=2024&amp;timeZone=Asia%2FTokyo&amp;fromYear=2024"',
  );
  listEvents.mockResolvedValueOnce({ data: [row], nextCursor: null });
  const detail = renderToStaticMarkup(
    await Transactions({
      searchParams: Promise.resolve({ ...filters, eventId: 'one', cursor: 'before' }),
    }),
  );
  expect(detail).toContain(query + '&amp;cursor=before"');
  expect(detail).toContain(query + '&amp;eventId=one"');
  expect(detail).not.toContain('Choose a year range');
});

it('offers an explicit swap for reversed years and rejects invalid or repeated ranges before reading', async () => {
  listEvents.mockClear();
  const render = async (fromYear: string | string[]) =>
    renderToStaticMarkup(
      await Transactions({
        searchParams: Promise.resolve({
          account: 'a',
          throughYear: '2024',
          timeZone: 'UTC',
          fromYear,
        }),
      }),
    );
  for (const invalid of [['2023', '2024'], '2008', ''])
    await expect(render(invalid)).rejects.toThrow();
  const swapped = await render('2025');
  expect(swapped).toContain('account=a&amp;fromYear=2024&amp;throughYear=2025&amp;timeZone=UTC');
  expect(swapped).not.toContain('/transactions/export');
  expect(listEvents).not.toHaveBeenCalled();
  listEvents.mockRejectedValueOnce(new ApiError(502, 'unsupported_filter', 'Unsupported'));
  const unsupported = await render('2024');
  expect(unsupported).toContain('cannot yet filter transactions by year range');
  expect(unsupported).not.toContain('/transactions/export');
});

it('offers the current report cutoff without forwarding a previous cursor', async () => {
  listEvents.mockResolvedValueOnce({ data: [], nextCursor: null });
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ asset: 'BTC', cursor: 'old' }) }),
  );
  expect(html).toContain(
    'href="/transactions?asset=BTC&amp;throughYear=2025&amp;timeZone=America%2FLos_Angeles"',
  );
});
it('withholds downloads when the API ignores the reporting period', async () => {
  listEvents.mockRejectedValueOnce(new ApiError(502, 'unsupported_filter', 'Unsupported'));
  const html = renderToStaticMarkup(
    await Transactions({ searchParams: Promise.resolve({ throughYear: '2025', timeZone: 'UTC' }) }),
  );
  expect(html).toContain('does not yet support a year-end cutoff');
  expect(html).not.toContain('/transactions/export');
});

it('keeps the receipt in the filter form, page links and both downloads', async () => {
  const importId = '6b81c2e4-58a8-4b82-8ec9-006660ed90d5';
  const render = () => Transactions({ searchParams: Promise.resolve({ importId, wallet: 'hot' }) });
  listEvents.mockResolvedValueOnce({ data: [], total: 3, nextCursor: 'after' });
  const html = renderToStaticMarkup(await render());
  expect(listEvents).toHaveBeenLastCalledWith(
    'owner',
    expect.objectContaining({ importId, wallet: 'hot', includeTotal: true }),
  );
  expect(html).toContain('name="importId" value="' + importId + '"');
  const filter = 'importId=' + importId + '&amp;wallet=hot';
  for (const format of ['json', 'csv'])
    expect(html).toContain('format=' + format + '&amp;' + filter);
  expect(html).toContain(filter + '&amp;cursor=after');
  expect(html).toContain(filter + '&amp;throughYear=2025');
  expect(html).toContain('Later uploads may have replaced some rows.');
  listEvents.mockRejectedValueOnce(new ApiError(502, 'unsupported_filter', 'older server'));
  const unsupported = renderToStaticMarkup(await render());
  expect(unsupported).toContain('cannot yet filter transactions by import');
  expect(unsupported).not.toContain('/transactions/export');
});

it('offers a related review for one exact detail without carrying the account, receipt or cursor into the queue', async () => {
  const eventId = 'a+b&c?#';
  const row = {
    id: eventId,
    accountName: 'personal',
    occurredAt: '2025-01-01T00:00:00Z',
    event: { kind: 'external_deposit', received: { asset: 'BTC', quantity: '1' } },
  };
  const render = async (data: (typeof row)[], requested?: string) => {
    listEvents.mockResolvedValueOnce({ data, nextCursor: null });
    return renderToStaticMarkup(
      await Transactions({
        searchParams: Promise.resolve({ eventId: requested, account: 'personal', cursor: 'c' }),
      }),
    );
  };
  const html = await render([row], eventId);
  for (const format of ['csv', 'json']) {
    expect(html).toContain(
      '/transactions/export?format=' +
        format +
        '&amp;account=personal&amp;eventId=a%2Bb%26c%3F%23"',
    );
  }
  expect(html).toContain('This transaction (CSV)');
  expect(html).not.toContain('Matching transactions (CSV)');
  expect(await render([], eventId)).not.toContain('/transactions/export');
  expect(await render([row], 'different')).not.toContain('/transactions/export');
  expect(html).toContain('href="/fixes?eventId=a%2Bb%26c%3F%23"');
  expect(html).toContain('Review 2025 issues and corrections for this transaction');
  expect(html).toContain('href="/report?eventId=a%2Bb%26c%3F%23#transaction-lines"');
  expect(html).toContain('See 2025 report lines for this transaction');
  expect(await render([], eventId)).not.toContain('#transaction-lines');
  expect(await render([row], 'different')).not.toContain('#transaction-lines');
  expect(await render([row])).not.toContain('#transaction-lines');
  expect(await render([], eventId)).not.toContain('/fixes?');
  expect(await render([row], 'different')).not.toContain('/fixes?');
  expect(await render([row])).not.toContain('/fixes?');
});

it('offers a full-history preview only on the account selection', async () => {
  listEvents.mockResolvedValue({ data: [], nextCursor: null, total: 0 });
  const render = async (params: Record<string, string>) =>
    renderToStaticMarkup(await Transactions({ searchParams: Promise.resolve(params) }));
  expect(await render({ account: 'A & B' })).toContain('/transactions/turbotax?account=A+%26+B');
  for (const params of [
    {},
    { account: 'test', asset: 'BTC' },
    { account: 'a', kind: 'income' },
    { account: 'a', eventId: 'e1' },
  ])
    expect(await render(params)).not.toContain('/transactions/turbotax?');
});
