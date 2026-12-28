import type * as Navigation from 'next/navigation';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../../lib/api-types';
import SavedWarnings from './page';

const { getImportWarnings } = vi.hoisted(() => ({ getImportWarnings: vi.fn() }));
vi.mock('../../../../lib/backend', () => ({ getBackend: () => ({ getImportWarnings }) }));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof Navigation>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));

const read = () =>
  SavedWarnings({
    params: Promise.resolve({ importId: 'receipt' }),
    searchParams: Promise.resolve({ page: '2', code: 'invalid_timestamp' }),
  });

it.each([
  new TypeError('fetch failed'),
  new ApiError(408, 'timeout', 'Request timed out'),
  new ApiError(429, 'rate_limit', 'Too many requests'),
  new ApiError(503, 'unavailable', 'Unavailable'),
])('offers a retry when the filtered warning page cannot be read', async (error) => {
  getImportWarnings.mockRejectedValueOnce(error);
  const html = renderToStaticMarkup(await read());
  expect(getImportWarnings).toHaveBeenLastCalledWith(
    'owner',
    'receipt',
    50,
    50,
    'invalid_timestamp',
    undefined,
  );
  expect(html).toContain('The warnings for this import could not be loaded.');
  expect(html).toContain('Retry loading warnings');
  expect(html).toContain('href="/import#history"');
  expect(html).not.toContain('/transactions');
  expect(html).not.toContain('Download this warning page');
});

it.each([400, 404])('preserves the missing-page response for status %i', async (status) => {
  getImportWarnings.mockRejectedValueOnce(new ApiError(status, 'not_found', 'Missing'));
  await expect(read()).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
});

it.each([401, 403])('preserves access errors for status %i', async (status) => {
  const error = new ApiError(status, 'forbidden', 'Access denied');
  getImportWarnings.mockRejectedValueOnce(error);
  await expect(read()).rejects.toBe(error);
});

it('offers a download only after the backend confirms the requested warning filter', async () => {
  const result = {
    accountName: 'wallet',
    filename: 'history.csv',
    total: 51,
    data: [{ line: 60, code: 'invalid_timestamp', message: 'Fixture' }],
  };
  getImportWarnings.mockResolvedValueOnce(result);
  const unconfirmed = renderToStaticMarkup(await read());
  expect(unconfirmed).not.toContain('Download this warning page');
  expect(unconfirmed).not.toContain('/export');
  expect(unconfirmed).not.toContain('Go to page');
  getImportWarnings.mockResolvedValueOnce({ ...result, code: 'invalid_timestamp' });
  const confirmed = renderToStaticMarkup(await read());
  expect(confirmed).toContain('Download this warning page (JSON)');
  expect(confirmed).toContain('>Invalid timestamp</option>');
  expect(confirmed).toContain('href="/import/warnings/receipt/export?code=invalid_timestamp"');
});

it('gives warnings on the same source line distinct fragment targets across saved pages', async () => {
  const warning = { line: 60, code: 'invalid_timestamp', message: 'Fixture' };
  getImportWarnings.mockResolvedValueOnce({
    accountName: 'wallet',
    filename: 'history.csv',
    code: warning.code,
    total: 52,
    data: [warning, { ...warning, message: 'Second warning' }],
  });
  const html = renderToStaticMarkup(await read());
  expect(html).toContain('id="warning-51"');
  expect(html).toContain('id="warning-52"');
});

it('keeps receipt-wide counts and jumps within the filtered page range', async () => {
  getImportWarnings.mockResolvedValueOnce({
    accountName: 'wallet',
    filename: null,
    code: 'invalid_timestamp',
    total: 101,
    countsByCode: { invalid_timestamp: 101, assumption: 65 },
    data: [{ line: 78, code: 'invalid_timestamp', message: 'Fixture' }],
  });
  const html = renderToStaticMarkup(await read());
  expect(html).toContain('All warning types (166)');
  expect(html).toContain('Invalid timestamp (101)');
  expect(html).toContain('Assumption (65)');
  expect(html).toContain('Unknown transaction type (0)');
  expect(html).toContain('Go to page');
  expect(html).toMatch(/<input[^>]*type="hidden"[^>]*name="code"[^>]*value="invalid_timestamp"/);
  expect(html).toMatch(/<input[^>]*min="1"[^>]*max="3"[^>]*name="page"[^>]*value="2"/);
});

it('shows available types even on an empty selection without a page jump', async () => {
  getImportWarnings.mockResolvedValueOnce({
    accountName: 'wallet',
    filename: null,
    code: 'assumption',
    total: 0,
    countsByCode: { invalid_timestamp: 101 },
    data: [],
  });
  const html = renderToStaticMarkup(
    await SavedWarnings({
      params: Promise.resolve({ importId: 'receipt' }),
      searchParams: Promise.resolve({ code: 'assumption' }),
    }),
  );
  expect(html).toContain('Invalid timestamp (101)');
  expect(html).toContain('Assumption (0)');
  expect(html).not.toContain('Go to page');
});

it('keeps the CSV line and code on page jumps and exports, hiding rows if the backend ignored the line', async () => {
  const render = async () =>
    renderToStaticMarkup(
      await SavedWarnings({
        params: Promise.resolve({ importId: 'receipt' }),
        searchParams: Promise.resolve({ code: 'assumption', line: '42' }),
      }),
    );
  const result = {
    accountName: 'wallet',
    filename: 'old.csv',
    code: 'assumption',
    total: 51,
    data: [{ line: 42, code: 'assumption', message: 'matched row' }],
  };
  for (const response of [
    result,
    { ...result, line: 41 },
    { ...result, line: 42, data: [{ ...result.data[0], line: 43 }] },
  ]) {
    getImportWarnings.mockResolvedValueOnce(response);
    const html = await render();
    expect(html).not.toContain('matched row');
    expect(html).not.toContain('Download this warning page');
    expect(html).not.toContain('/export');
  }
  getImportWarnings.mockResolvedValueOnce({ ...result, line: 42 });
  const html = await render();
  expect(getImportWarnings).toHaveBeenLastCalledWith('owner', 'receipt', 0, 50, 'assumption', 42);
  expect(html).toContain('matched row');
  expect(html).toContain('page=2&amp;code=assumption&amp;line=42');
  expect(html).toContain('export?code=assumption&amp;line=42');
  expect(html).toMatch(/<input[^>]*type="hidden"[^>]*name="line"[^>]*value="42"/);
  expect(html).toContain('Clear warning filters');
});
it.each(['0', '-1', '01', '1e2', '2.5', '1000000000', ['2', '3']])(
  'rejects invalid physical line %s',
  async (line) => {
    await expect(
      SavedWarnings({
        params: Promise.resolve({ importId: 'receipt' }),
        searchParams: Promise.resolve({ line }),
      }),
    ).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  },
);

it('opens all types from a matched warning but avoids links back to the same line', async () => {
  for (const code of ['assumption', undefined]) {
    getImportWarnings.mockResolvedValueOnce({
      accountName: 'wallet',
      filename: null,
      total: 1,
      code,
      line: 8,
      data: [{ line: 8, code: 'assumption', message: 'Fixture' }],
    });
    const html = renderToStaticMarkup(
      await SavedWarnings({
        params: Promise.resolve({ importId: 'receipt' }),
        searchParams: Promise.resolve({ line: '8', ...(code && { code }) }),
      }),
    );
    expect(html.includes('href="/import/warnings/receipt?line=8"')).toBe(Boolean(code));
  }
});
