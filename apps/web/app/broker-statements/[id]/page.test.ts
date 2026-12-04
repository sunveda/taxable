import { hash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import StatementPage from './page';

const { getStatement, getStatementSource } = vi.hoisted(() => ({
  getStatement: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));
vi.mock('../../../lib/backend', () => ({
  getBackend: () => ({ getStatement, getStatementSource }),
}));

it('keeps the checksum-pinned original available when a normalized row is missing', async () => {
  const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
  const csv =
    'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\nsale,BTC,1,2025-06-01,50,10,covered';
  const sha256 = hash('sha256', csv);
  getStatement.mockResolvedValueOnce({ id, sha256, taxYear: 2025, lineCount: 1, lines: [] });
  getStatementSource.mockResolvedValueOnce(new Response(csv));
  const html = renderToStaticMarkup(await StatementPage({ params: Promise.resolve({ id }) }));
  expect(html).toContain('/broker-statements/' + id + '/source?sha256=' + sha256);
  expect(html).toContain('Could not verify the statement rows');
  expect(html).not.toContain('<table');
  expect(html).not.toContain('/snapshot?');
});
