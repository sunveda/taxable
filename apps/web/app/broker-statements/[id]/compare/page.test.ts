import { hash } from 'node:crypto';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { parseBrokerStatement } from '@svdt/importers';
import CompareStatements from './page';

const { getStatement, getStatementSource } = vi.hoisted(() => ({
  getStatement: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));
vi.mock('../../../../lib/backend', () => ({
  getBackend: () => ({ getStatement, getStatementSource }),
}));

const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
const other = '23ce0e61-7461-40df-9906-d8e46b269b84';
const row = (sale: string, basis: string, proceeds = '50') =>
  'sale,BTC,1,2025-06-01,' + proceeds + ',' + basis + ',covered,' + sale;
async function compare(
  left: string[],
  right: string[],
  query: Record<string, string | string[]> = {},
  tamper = false,
) {
  for (const [statementId, rows] of [
    [id, left],
    [other, right],
  ] as const) {
    const csv = [
      'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,sale_transaction_id',
      ...rows,
    ].join('\n');
    getStatement.mockResolvedValueOnce({
      id: statementId,
      accountName: 'exchange',
      createdAt: '2025-12-31T12:00:00Z',
      taxYear: 2025,
      lineCount: rows.length,
      sha256: hash('sha256', csv),
      lines: parseBrokerStatement(csv, 2025),
    });
    getStatementSource.mockResolvedValueOnce(
      new Response(tamper && statementId === other ? csv + ' ' : csv),
    );
  }
  return renderToStaticMarkup(
    await CompareStatements({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ other, ...query }),
    }),
  );
}

it('links both verified originals at their own line numbers and counts only paired field changes', async () => {
  const html = await compare(
    [row('sale-A', ''), row('same', '2'), row('only-left', '8')],
    [row('only-right', '8'), row('same', '2.00'), row('sale-A', '0', '60')],
    { difference: 'costBasis' },
  );
  expect(html).toContain('Unchanged rows · 1');
  expect(html).toContain('All differences (3)');
  expect(html).toContain('Changed sale (1)');
  expect(html).toContain('Only in comparison (1)');
  expect(html).toContain('Only in baseline (1)');
  expect(html).toMatch(/value="costBasis"[^>]*>[^<]+ \(1\)/);
  expect(html).toMatch(/value="proceeds"[^>]*>[^<]+ \(1\)/);
  expect(html).not.toContain('value="asset"');
  expect(html).toContain('/broker-statements/' + id + '?line=2#broker-line-2');
  expect(html).toContain('/broker-statements/' + other + '?line=4#broker-line-4');
  expect(html).toContain('/broker-statements/' + other + '/compare?other=' + id);
  expect(html).toContain('<dd>0</dd>');
  expect(html).not.toContain('only-left');
  expect(html).not.toContain('only-right');
});

it('keeps repeated lot IDs unpaired even if one lot was unchanged', async () => {
  const left = [row('lots', '2'), row('lots', '3')],
    right = [row('lots', '2'), row('lots', '4')];
  const empty = await compare(left, right, { difference: 'changed' });
  expect(empty).toContain('No differences match this filter');
  expect(empty).not.toContain('<table');
  const single = await compare(left, right, { difference: 'baseline' });
  expect(single).toContain(id + '?line=3#broker-line-3');
  expect(single).not.toContain(other + '?line=');
  expect(single).not.toContain('<optgroup');
});

it('keeps both IDs and the field across pages, then clamps beyond the final page', async () => {
  const left = Array.from({ length: 26 }, (_, i) => row('txn-' + i, '2'));
  const right = Array.from({ length: 26 }, (_, i) => row('txn-' + i, '3')).reverse();
  const first = await compare(left, right, { difference: 'costBasis' });
  expect(first).toContain(
    id + '/compare?other=' + other + '&amp;difference=costBasis&amp;page=2#statement-review',
  );
  expect(first.match(/role="rowheader"/g)).toHaveLength(25);
  const last = await compare(left, right, { difference: 'costBasis', page: '100' });
  expect(last).toContain('26 of 26 · 26 differences in total');
  expect(last).toContain(id + '?line=27#broker-line-27');
  expect(last).toContain(other + '?line=2#broker-line-2');
  expect(last.match(/role="rowheader"/g)).toHaveLength(1);
  expect(last).toContain(
    id + '/compare?other=' + other + '&amp;difference=costBasis#statement-review',
  );
});

it('rejects ambiguous and unknown filters without leaking an unfiltered table', async () => {
  for (const difference of [['changed', 'baseline'], '__proto__']) {
    const html = await compare([row('A', '2')], [row('A', '3')], { difference });
    expect(html).toContain('Unknown difference filter');
    expect(html).not.toContain('<table');
    expect(html).toContain(id + '/compare?other=' + other + '#statement-review');
  }
});

it('withholds comparison controls and line links if the other source changed', async () => {
  const html = await compare([row('A', '2')], [row('A', '3')], {}, true);
  expect(html).toContain('Could not verify the statement rows');
  expect(html).not.toContain('broker-line-');
  expect(html).not.toContain('<form');
});
