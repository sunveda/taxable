import { hash } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseBrokerStatement } from '@svdt/importers';
import { beforeEach, expect, it, vi } from 'vitest';
import Compare from '../page';
import { GET } from './route';

const { getStatement, getStatementSource } = vi.hoisted(() => ({
  getStatement: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', getStatement, getStatementSource }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const id = '00000000-0000-4000-8000-00000000010a';
const other = '00000000-0000-4000-8000-00000000010b';
const csv = (key: string) =>
  [
    '\uFEFFkind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,sale_transaction_id',
    'sale,BTC,1,2025-01-01,100,1.00,covered,same',
    key === id
      ? 'sale,BTC,1,2025-01-02,99,,covered,pair'
      : 'sale,BTC,1,2025-01-02,99,0,covered,pair',
    'sale,BTC,1,2025-01-03,10,2,covered,' + (key === id ? 'left' : 'right'),
  ].join('\r\n');
function snapshot(key: string) {
  const text = csv(key);
  return {
    id: key,
    accountName: 'exchange',
    taxYear: 2025,
    lineCount: 3,
    lines: parseBrokerStatement(text, 2025),
    sha256: hash('sha256', text),
    createdAt: '2026-01-01T00:00:00Z',
  };
}
beforeEach(() => {
  getStatement.mockReset().mockImplementation(async (_user, key) => snapshot(key));
  getStatementSource.mockReset().mockImplementation(async (_user, key) => new Response(csv(key)));
});
const params = Promise.resolve({ id });
async function pageLink(difference: string) {
  const html = renderToStaticMarkup(
    await Compare({ params, searchParams: Promise.resolve({ other, difference }) }),
  );
  const url = html.match(/href="([^"]+\/package\?[^"]+)"/)?.[1]?.replaceAll('&amp;', '&');
  const digest = new URL(url!, 'https://example.test').searchParams.get('sha256')!;
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  expect(html).toContain(
    'files=&quot;$HOME/Downloads/broker-comparison-' + digest.slice(0, 12) + '.zip&quot;',
  );
  expect(html).toContain('check-statement-comparison &quot;$files&quot; ' + digest);
  return url!;
}
function download(path: string) {
  return GET(new Request(new URL(path, 'https://example.test')), { params });
}

it('exports the verified originals byte for byte and all differences from a filtered view', async () => {
  const path = await pageLink('baseline');
  expect(await pageLink('costBasis')).toBe(path);
  const res = await download(path);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(res.headers.get('content-type')).toBe('application/zip');
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual(['baseline.csv', 'comparison.csv', 'comparison.json']);
  expect(files['baseline.csv']).toEqual(new TextEncoder().encode(csv(id)));
  expect(files['comparison.csv']).toEqual(new TextEncoder().encode(csv(other)));
  const digest = hash('sha256', files['comparison.json']!);
  expect(path).toContain('sha256=' + digest);
  expect(res.headers.get('content-disposition')).toContain(
    'broker-comparison-' + digest.slice(0, 12) + '.zip',
  );
  const doc = JSON.parse(strFromU8(files['comparison.json']!));
  expect(doc).toEqual({
    format: 'svdt-broker-comparison-v1',
    accountName: 'exchange',
    taxYear: 2025,
    baseline: { id, sha256: snapshot(id).sha256, lineCount: 3 },
    comparison: { id: other, sha256: snapshot(other).sha256, lineCount: 3 },
    unchanged: 1,
    differences: [
      {
        kind: 'changed_sale',
        before: snapshot(id).lines[1],
        after: snapshot(other).lines[1],
        changedFields: ['costBasis'],
      },
      { kind: 'baseline_only', before: snapshot(id).lines[2] },
      { kind: 'comparison_only', after: snapshot(other).lines[2] },
    ],
  });
  expect(getStatement.mock.calls.every(([user]) => user === 'owner')).toBe(true);
  expect(getStatementSource.mock.calls.every(([user]) => user === 'owner')).toBe(true);
});

it('rejects repeated, missing, invalid and self-comparison parameters before a lookup', async () => {
  const digest = 'b'.repeat(64);
  for (const args of [
    'other=' + other,
    'sha256=' + digest,
    'other=abc&sha256=' + digest,
    'other=' + id.toUpperCase() + '&sha256=' + digest,
    'other=' + other + '&sha256=bad',
    'other=' + other + '&other=' + id + '&sha256=' + digest,
    'other=' + other + '&sha256=' + digest + '&sha256=' + digest,
  ]) {
    const res = await download('/?' + args);
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  }
  expect(getStatement).not.toHaveBeenCalled();
});

it('requires matching returned IDs, ledger account and year before reading either original', async () => {
  for (const patch of [{ accountName: 'different' }, { taxYear: 2026 }, { id }]) {
    getStatement
      .mockResolvedValueOnce(snapshot(id))
      .mockResolvedValueOnce({ ...snapshot(other), ...patch });
    const response = await download('/?other=' + other + '&sha256=' + 'b'.repeat(64));
    expect(response.status).toBe(404);
    expect(response.headers.has('content-disposition')).toBe(false);
  }
  expect(getStatementSource).not.toHaveBeenCalled();
});

it('withholds the ZIP if a source or normalized row changes or the saved pair no longer matches', async () => {
  const path = await pageLink('changed');
  getStatementSource
    .mockResolvedValueOnce(new Response(csv(id)))
    .mockResolvedValueOnce(new Response(csv(other) + '\n'));
  expect((await download(path)).status).toBe(409);
  getStatement.mockResolvedValueOnce({ ...snapshot(id), lines: [] });
  expect((await download(path)).status).toBe(409);
  getStatement.mockImplementation(async (_user, key) => ({
    ...snapshot(key),
    accountName: 'different',
  }));
  const stale = await download(path);
  expect(stale.status).toBe(409);
  expect(stale.headers.has('content-disposition')).toBe(false);
  expect(await stale.text()).not.toContain('different');
});
