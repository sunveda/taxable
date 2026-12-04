import { hash } from 'node:crypto';
import { parseBrokerStatement } from '@svdt/importers';
import { describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const { getStatement, getStatementSource } = vi.hoisted(() => ({
  getStatement: vi.fn(),
  getStatementSource: vi.fn(),
}));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'ja' }),
}));
vi.mock('../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', getStatement, getStatementSource }),
}));
const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
const csv =
  'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\r\nsale,BTC,0.01,2025-06-01,902.50,500,covered';
const sha256 = hash('sha256', csv);
const snapshot = {
  id,
  sha256,
  taxYear: 2025,
  lineCount: 1,
  lines: parseBrokerStatement(csv, 2025),
};
const download = (query = 'sha256=' + sha256) =>
  GET(new Request('http://localhost/?' + query), { params: Promise.resolve({ id }) });
describe('selected broker statement download', () => {
  it('downloads the complete snapshot for the selected user and checksum', async () => {
    getStatement.mockResolvedValueOnce(snapshot);
    getStatementSource.mockResolvedValueOnce(new Response(csv));
    const res = await download();
    expect(getStatement).toHaveBeenCalledWith('owner', id);
    expect(getStatementSource).toHaveBeenCalledWith('owner', id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-disposition')).toContain('broker-statement-' + id + '.json');
    expect(await res.json()).toEqual(snapshot);
  });
  it.each(['', 'sha256=no', 'sha256=' + sha256 + '&sha256=' + sha256])(
    'requires exactly one checksum',
    async (query) => {
      expect((await download(query)).status).toBe(400);
    },
  );
  it.each([
    { id: '00000000-0000-4000-8000-000000000009' },
    { sha256: 'b'.repeat(64) },
    { lineCount: 2 },
  ])('withholds a mismatched or incomplete snapshot', async (change) => {
    getStatement.mockResolvedValueOnce({ ...snapshot, ...change });
    const res = await download();
    expect(res.status).toBe(502);
    expect(res.headers.has('content-disposition')).toBe(false);
    expect(await res.text()).toContain('確認できません');
  });
  it.each([
    ['edited amount', { ...snapshot, lines: [{ ...snapshot.lines[0], proceeds: '902.51' }] }, csv],
    ['changed original bytes', snapshot, csv + '\n'],
  ] as const)('withholds the snapshot for %s', async (_name, data, original) => {
    getStatement.mockResolvedValueOnce(data);
    getStatementSource.mockResolvedValueOnce(new Response(original));
    const response = await download();
    expect(response.status).toBe(409);
    expect(response.headers.has('content-disposition')).toBe(false);
    expect(await response.text()).toContain('確認できません');
  });
});
