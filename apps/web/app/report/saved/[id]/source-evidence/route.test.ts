import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../../lib/api-types';
import { GET } from './route';

const { savedSource } = vi.hoisted(() => ({ savedSource: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({ getBackend: () => ({ savedSource }) }));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const reportId = 'a'.repeat(64);
const source = {
  eventId: 'kraken:wallet/円:A+B',
  importId: '4be877df-a807-4dd7-ab72-610fdfe34bb3',
  filename: '出力.csv',
  sha256: 'b'.repeat(64),
  sourceRows: {
    header: ['id', 'memo', 'memo', ''],
    rows: [
      { line: 4, fields: ['A', 'quoted, field', 'first\nsecond', ''] },
      { line: 7, fields: ['B', '', '0.100000000000000001', ''] },
    ],
  },
};
const query = new URLSearchParams({ eventId: source.eventId }).toString();
function download(id: string, search: string) {
  return GET(new Request('http://localhost/report/saved/' + id + '/source-evidence?' + search), {
    params: Promise.resolve({ id }),
  });
}

describe('saved source evidence download', () => {
  beforeEach(() => savedSource.mockReset());

  it('exports all archived rows with their source and report identities', async () => {
    savedSource.mockResolvedValue(source);
    const response = await download(reportId, query);
    expect(savedSource).toHaveBeenCalledWith('owner', reportId, source.eventId);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="svdt-source-a{12}-[0-9a-f]{12}\.json"$/,
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ ...source, reportId });
  });

  it.each([
    ['invalid', query],
    [reportId, ''],
    [reportId, query + '&' + query],
  ])('rejects a malformed selection', async (id, search) => {
    const response = await download(id, search);
    expect(response.status).toBe(400);
    expect(savedSource).not.toHaveBeenCalled();
    expect(response.headers.has('content-disposition')).toBe(false);
  });

  it('returns no attachment for an unavailable archive or a mismatched event', async () => {
    savedSource.mockRejectedValueOnce(
      new ApiError(409, 'invalid_saved_source', 'Unreadable source'),
    );
    savedSource.mockResolvedValueOnce({ ...source, eventId: 'other' });
    for (const status of [409, 502]) {
      const response = await download(reportId, query);
      expect(response.status).toBe(status);
      expect(await response.text()).toBe('The archived CSV rows could not be loaded.');
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.has('content-disposition')).toBe(false);
    }
  });
});
