import { createElement } from 'react';
import type * as ReactModule from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api-types';
import { uploadStatement } from './actions';
import { StatementUpload } from './upload';

vi.mock('../../lib/session', () => ({
  getSession: async () => ({ userId: 'user', lang: 'en' }),
}));
const { importStatement, retryState } = vi.hoisted(() => ({
  importStatement: vi.fn(),
  retryState: vi.fn<() => Awaited<ReturnType<typeof uploadStatement>>>(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: () => [retryState(), () => {}, false],
}));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ mode: 'api', importStatement }) }));

function form(account: string, year: string) {
  const data = new FormData();
  data.set('account', account);
  data.set('year', year);
  data.set('file', new File(['statement'], 'statement.csv'));
  return data;
}

describe('broker statement upload retries', () => {
  afterEach(() => vi.resetAllMocks());

  it('returns the submitted destination alongside the source line when the API rejects a row', async () => {
    importStatement.mockRejectedValue(
      new ApiError(422, 'invalid_statement', 'Unexpected number of fields.', 3),
    );
    const result = await uploadStatement(null, form('wallet-A', '2025'));
    expect(result).toEqual({
      account: 'wallet-A',
      year: 2025,
      error: 'Source line 3 · Unexpected number of fields.',
    });
    expect(importStatement).toHaveBeenCalledWith('user', 'wallet-A', 2025, expect.any(Uint8Array));
    retryState.mockReturnValue(result);
    const html = renderToStaticMarkup(
      createElement(StatementUpload, { lang: 'en', account: 'other', year: 2026 }),
    );
    expect(html).toMatch(/<input[^>]*name="account"[^>]*value="wallet-A"/);
    expect(html).toMatch(/<input[^>]*name="year"[^>]*value="2025"/);
    expect(html).toContain('Source line 3');
  });

  it.each([
    ['bad account', '2025', '', 2025],
    ['wallet-B', '2024', 'wallet-B', ''],
  ] as const)(
    'returns the valid destination field on input errors (%s, %s)',
    async (account, year, keptAccount, keptYear) => {
      expect(await uploadStatement(null, form(account, year))).toMatchObject({
        account: keptAccount,
        year: keptYear,
      });
      expect(importStatement).not.toHaveBeenCalled();
    },
  );
});
