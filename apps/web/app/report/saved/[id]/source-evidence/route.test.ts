import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../../lib/api-types';
import { GET } from './route';

const { savedSource, explainFigure } = vi.hoisted(() => ({
  savedSource: vi.fn(),
  explainFigure: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ savedSource, explainFigure }),
}));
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
  beforeEach(() => {
    savedSource.mockReset();
    explainFigure.mockReset();
  });

  it('exports all archived rows with their source and report identities', async () => {
    savedSource.mockResolvedValue({ ...source, importerId: 'kraken.ledgers.csv.v1' });
    const response = await download(reportId, query);
    expect(savedSource).toHaveBeenCalledWith('owner', reportId, source.eventId);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="svdt-source-a{12}-[0-9a-f]{12}\.json"$/,
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ ...source, reportId });
  });

  it('exports the archived importer in the versioned document under a distinct filename', async () => {
    const importerId = 'kraken.ledgers.csv.v1';
    savedSource.mockResolvedValue({ ...source, importerId });
    const current = await download(reportId, query + '&version=2');
    const legacy = await download(reportId, query);
    expect(current.status).toBe(200);
    expect(await current.json()).toEqual({ ...source, reportId, importerId });
    expect(await legacy.json()).toEqual({ ...source, reportId });
    expect(current.headers.get('content-disposition')).toMatch(/-v2\.json"$/);
    expect(current.headers.get('content-disposition')).not.toEqual(
      legacy.headers.get('content-disposition'),
    );
    savedSource.mockResolvedValue(source);
    expect(await (await download(reportId, query + '&version=2')).json()).toEqual({
      ...source,
      reportId,
    });
  });

  it('indexes linked events for disposal amounts and year-end lot balances', async () => {
    savedSource.mockResolvedValue(source);
    const rulePack = { id: 'us', version: 'archived-version', status: 'draft' };
    const rules = [
      {
        id: 'known',
        citation: { summary: 'Example rule', source: 'Fixture', reviewStatus: 'draft' },
      },
      { id: 'historical-only', citation: null },
    ];
    const names = new Set<string | null>();
    const cases = [
      ['/disposals/0/quantity', '0.100000000000000001', 'ETH'],
      ['/disposals/0/proceeds', '254.91', 'USD'],
      ['/lots/27/yearEnd/quantity', '0.000000041', 'BTC'],
      ['/lots/27/yearEnd/costBasis', '0', 'USD'],
    ] as const;
    for (const [path, value, unit] of cases) {
      explainFigure.mockResolvedValueOnce({
        reportId,
        path,
        value,
        unit,
        rulePack,
        rules,
        sourceTransactions: [
          { eventId: 'lot-purchase', archivedSourceHref: '/purchase' },
          { eventId: source.eventId, archivedSourceHref: '/saved-source' },
          { eventId: 'legacy-transfer', archivedSourceHref: null },
        ],
      });
      const response = await download(reportId, query + '&' + new URLSearchParams({ path }));
      expect(await response.json()).toEqual({
        ...source,
        reportId,
        figure: {
          path,
          value,
          unit,
          rulePack,
          rules,
          sourceTransactions: [
            { eventId: 'lot-purchase', hasArchivedRows: true },
            { eventId: source.eventId, hasArchivedRows: true },
            { eventId: 'legacy-transfer', hasArchivedRows: false },
          ],
        },
      });
      expect(explainFigure).toHaveBeenCalledWith('owner', reportId, path);
      names.add(response.headers.get('content-disposition'));
    }
    expect(savedSource.mock.calls).toEqual(cases.map(() => ['owner', reportId, source.eventId]));
    expect(names.size).toBe(cases.length);
  });

  it('requires the archived event to belong to the selected figure', async () => {
    const path = '/income/0/quantity';
    explainFigure.mockResolvedValue({
      reportId,
      path,
      value: '1',
      unit: 'ETH',
      sourceTransactions: [{ eventId: 'elsewhere', archivedSourceHref: '/source' }],
    });
    const response = await download(reportId, query + '&' + new URLSearchParams({ path }));
    expect(response.status).toBe(404);
    expect(response.headers.has('content-disposition')).toBe(false);
    expect(savedSource).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid', query],
    [reportId, ''],
    [reportId, query + '&' + query],
    [reportId, query + '&path='],
    [reportId, query + '&version=3'],
    [reportId, query + '&version=2&version=1'],
    [reportId, query + '&path=/income/0/quantity&path=/income/0/value'],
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
