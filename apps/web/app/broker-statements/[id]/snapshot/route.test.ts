import { describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const { getStatement } = vi.hoisted(() => ({ getStatement: vi.fn() }));
vi.mock('../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'ja' }),
}));
vi.mock('../../../../lib/backend', () => ({ getBackend: () => ({ mode: 'api', getStatement }) }));
const id = '23ce0e61-7461-40df-9906-d8e46b269b83';
const sha256 = 'a'.repeat(64);
const snapshot = { id, sha256, lineCount: 1, lines: [{ sourceLine: 2 }] };
const download = (query = 'sha256=' + sha256) =>
  GET(new Request('http://localhost/?' + query), { params: Promise.resolve({ id }) });
describe('selected broker statement download', () => {
  it('downloads the complete snapshot for the selected user and checksum', async () => {
    getStatement.mockResolvedValueOnce(snapshot);
    const res = await download();
    expect(getStatement).toHaveBeenCalledWith('owner', id);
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
});
