import { createElement } from 'react';
import type * as ReactModule from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ImportForm } from './import-form';
import type { ImportState } from '../actions';

const { receipt } = vi.hoisted(() => ({ receipt: vi.fn<() => ImportState>() }));
vi.mock('../actions', () => ({ importFile: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: () => [receipt(), () => {}, false],
}));

it('uses the submitted account for both the ledger and an earlier event on the receipt', () => {
  receipt.mockReturnValue({
    status: 'done',
    account: 'wallet-2',
    result: {
      importId: 'receipt',
      importer: { id: 'bitflyer.trade-history.csv.v1', name: 'bitFlyer', status: 'unverified' },
      encoding: 'utf-8',
      stats: { rows: 1, imported: 0, skipped: 0 },
      warnings: [
        { line: 2, code: 'unsupported_type', message: 'AssetLock', previousEventIds: ['old:2'] },
      ],
      upserted: 0,
      supersededWithdrawalFees: 0,
      conflicts: [],
    },
  });
  const html = renderToStaticMarkup(
    createElement(ImportForm, { lang: 'en', formats: [], accounts: ['other'] }),
  );
  expect(html).toContain('href="/transactions?account=wallet-2"');
  expect(html).toContain('href="/transactions?account=wallet-2&amp;eventId=old%3A2"');
});
