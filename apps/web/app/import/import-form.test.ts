import { readFileSync } from 'node:fs';
import { importCsv } from '@svdt/importers';
import { createElement } from 'react';
import type * as ReactModule from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ImportForm } from './import-form';
import type { ImportWarning } from '../../lib/api-types';
import type { ImportState } from '../actions';

const { receipt } = vi.hoisted(() => ({ receipt: vi.fn<() => ImportState>() }));
vi.mock('../actions', () => ({ importFile: vi.fn() }));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: () => [receipt(), () => {}, false],
}));

function renderReceipt(
  warnings: ImportWarning[],
  conflicts: string[] = [],
  lang: 'en' | 'ja' = 'en',
  counts = { parsed: 0, upserted: 0 },
  skippedWithdrawalPairs = 0,
) {
  receipt.mockReturnValue({
    status: 'done',
    account: 'wallet-2',
    result: {
      importId: 'receipt',
      importer: { id: 'bitflyer.trade-history.csv.v1', name: 'bitFlyer', status: 'unverified' },
      encoding: 'utf-8',
      stats: { rows: counts.parsed, imported: counts.parsed, skipped: 0 },
      warnings,
      upserted: counts.upserted,
      skippedWithdrawalPairs,
      supersededWithdrawalFees: 0,
      conflicts,
    },
  });
  return renderToStaticMarkup(
    createElement(ImportForm, { timeZone: 'Asia/Tokyo', lang, formats: [], accounts: ['other'] }),
  );
}

it.each(['en', 'ja'] as const)(
  'shows the submitted format and its literal headings in %s',
  (lang) => {
    const formats = [
      { id: 'sample', name: 'Sample CSV', requiredColumns: ['asset', 'amount'], verified: false },
    ];
    const render = () =>
      renderToStaticMarkup(
        createElement(ImportForm, { timeZone: 'Asia/Tokyo', lang, formats, accounts: [] }),
      );
    receipt.mockReturnValue({
      status: 'error',
      error: 'unknownFormat',
      account: 'wallet',
      importerId: 'sample',
    });
    const selected = render();
    expect(selected).not.toMatch(/<details[^>]*open/);
    expect(selected).toMatch(/<option[^>]*value="sample"[^>]*selected/);
    expect(selected).toContain(lang === 'en' ? 'asset, amount' : 'asset、amount');
    expect(selected).toContain(lang === 'en' ? 'Sample CSV requires' : 'Sample CSV の見出し行');
    receipt.mockReturnValue({
      status: 'error',
      error: 'unknownFormat',
      account: 'wallet',
      importerId: '',
    });
    const unknown = render();
    expect(unknown).toContain(lang === 'en' ? 'Unrecognized format' : '対応していない形式');
    expect(unknown).toMatch(/<details[^>]*open/);
    expect(unknown).toContain('href="/templates/svdt-canonical-v1.csv" download');
    for (const kind of ['trade', 'transfer', 'deposit', 'withdrawal', 'fee', 'income', 'ignore'])
      expect(unknown).toContain('<code>' + kind + '</code>');
  },
);

it('imports the worked trade with the real blank template and optional fee valuation', () => {
  const header = readFileSync(
    new URL('../../public/templates/svdt-canonical-v1.csv', import.meta.url),
    'utf8',
  ).trimEnd();
  expect(header).not.toMatch(/[\r\n]/);
  const columns = header.split(',');
  expect(new Set(columns).size).toBe(19);
  const html = renderReceipt([], []);
  const example = Object.fromEntries(
    Array.from(
      html.matchAll(/<th scope="row"><code>(\w+)<\/code><\/th><td>([^<]+)<\/td>/g),
      ([, key, value]) => [key, value],
    ),
  );
  expect(Object.keys(example)).toHaveLength(8);
  for (const key of Object.keys(example)) expect(columns).toContain(key);
  const values: Record<string, string | undefined> = {
    ...example,
    fee_value: '5',
    fee_value_currency: 'USD',
    id: 'example',
  };
  const parsed = importCsv(header + '\n' + columns.map((key) => values[key] ?? '').join(','), {
    accountId: 'wallet',
  });
  expect(parsed.importer.id).toBe('svdt.canonical.v1');
  expect(parsed.warnings).toEqual([]);
  expect(parsed.events).toMatchObject([
    { kind: 'trade', accountId: 'wallet', fee: { value: { currency: 'USD' } } },
  ]);
});

it('keeps the submitted account and format after an invalid CSV, without changing the error', () => {
  receipt.mockReturnValue({
    status: 'error',
    error: 'duplicateColumn',
    detail: 'fee',
    line: 2,
    account: 'wallet-B',
    importerId: 'sample',
  });
  const html = renderToStaticMarkup(
    createElement(ImportForm, {
      timeZone: 'Asia/Tokyo',
      lang: 'en',
      formats: [{ id: 'sample', name: 'Sample CSV', requiredColumns: ['amount'], verified: false }],
      accounts: ['wallet-A'],
    }),
  );
  expect(html).toMatch(/<input[^>]*name="account"[^>]*value="wallet-B"/);
  expect(html).toMatch(/<option[^>]*value="sample"[^>]*selected/);
  expect(html).toContain('A column name appears more than once');
  expect(html).not.toContain('Sample CSV requires');
});

const linked = {
  line: 2,
  code: 'unsupported_type',
  message: 'AssetLock',
  previousEventIds: ['old:2', 'old:2:fee'],
};
const unlinked = { line: 3, code: 'invalid_number', message: 'Invalid amount' };

it('uses the submitted account for both the ledger and an earlier event on the receipt', () => {
  const html = renderReceipt([linked]);
  expect(html).toContain('href="/transactions?account=wallet-2"');
  expect(html).toContain('href="/transactions?account=wallet-2&amp;eventId=old%3A2"');
});

it('counts linked warnings once even when they have multiple earlier entries', () => {
  const html = renderReceipt([unlinked, linked]);
  expect(html).toContain('Only show warnings with earlier ledger entries (1)');
  expect(html).toContain('Invalid amount');
  expect(html).toContain('old:2:fee');
});

it.each([{ warnings: [linked] }, { warnings: [unlinked] }, { warnings: [] }])(
  'omits the filter for a single warning group',
  ({ warnings }) => {
    expect(renderReceipt(warnings)).not.toContain('type="checkbox"');
  },
);

it.each(['en', 'ja'] as const)(
  'links each distinct conflicting ID across source accounts in %s',
  (lang) => {
    const conflicts = ['id&1', 'id&1', ...Array.from({ length: 50 }, (_, i) => 'id/' + i)];
    const html = renderReceipt([], conflicts, lang);
    expect(html).toContain(lang === 'en' ? '52 ID conflicts' : 'ID重複 52件');
    expect(html).toContain(lang === 'en' ? '1–50 of 51' : '全51件中1〜50件');
    expect(html.match(/href="\/transactions\?eventId=id%261"/g)).toHaveLength(1);
    expect(html).toContain('href="/transactions?eventId=id%2F48"');
    expect(html).not.toContain('eventId=id%2F49');
  },
);

it('explains skipped withdrawal pairs independently of the conflict count', () => {
  expect(renderReceipt([], ['parent', 'fee'], 'en', { parsed: 1, upserted: 0 }, 1)).toContain(
    'Skipped 1 withdrawal and fee pair',
  );
  expect(renderReceipt([], ['parent'], 'ja', { parsed: 1, upserted: 0 }, 1)).toContain(
    '1組スキップ',
  );
  expect(renderReceipt([], ['other'])).not.toContain('withdrawal and fee pair');
});

it.each(['en', 'ja'] as const)('distinguishes parsed rows from ledger writes in %s', (lang) => {
  const collision = renderReceipt([], ['old-id'], lang, { parsed: 1, upserted: 0 });
  expect(collision).toContain(lang === 'en' ? '1 source row parsed' : '読み取り済み 1行');
  expect(collision).toContain(
    lang === 'en' ? '0 ledger transactions saved' : '台帳に保存した取引 0件',
  );
  expect(collision).toContain(
    lang === 'en' ? '0 rows skipped during parsing' : '読み取り時にスキップ 0行',
  );
  const withdrawal = renderReceipt([], [], lang, { parsed: 1, upserted: 2 });
  expect(withdrawal).toContain(
    lang === 'en' ? '2 ledger transactions saved' : '台帳に保存した取引 2件',
  );
});

it('opens the whole line from an upload without forwarding other filters or file warnings', () => {
  const html = renderReceipt([linked, unlinked, { ...unlinked, line: null }]);
  expect(html).toContain(
    'href="/import/warnings/receipt?line=2" target="_blank" rel="noopener noreferrer"',
  );
  expect(html).toContain('href="/import/warnings/receipt?line=3"');
  expect(html.match(/receipt\?line=/g)).toHaveLength(2);
  expect(html).toContain('href="/import/warnings/receipt?page=1#warning-1"');
  expect(html).toContain('Check all saved warnings for line 3 (new tab)');
});
