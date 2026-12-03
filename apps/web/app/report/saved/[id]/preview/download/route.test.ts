import { expect, it, vi } from 'vitest';
import { GET } from './route';
import { t } from '../../../../../../lib/i18n';
import { ApiError } from '../../../../../../lib/api-types';

vi.mock('server-only', () => ({}));

const before = 'a'.repeat(64);
const after = 'b'.repeat(64);
const { downloadPreview } = vi.hoisted(() => ({ downloadPreview: vi.fn() }));
vi.mock('../../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadPreview }),
}));
vi.mock('../../../../../../lib/session', () => ({
  getSession: async () => ({
    userId: 'owner',
    lang: 'en',
    jurisdiction: 'us',
    taxYear: 2025,
    method: 'HIFO',
    timeZone: 'America/New_York',
    priceId: 'prices',
    openingIds: { USD: 'opening', JPY: null },
  }),
}));
const read = () =>
  GET(new Request('http://localhost/report/saved/' + before + '/preview/download?after=' + after), {
    params: Promise.resolve({ id: before }),
  });

it('downloads the reviewed preview with the current workspace inputs', async () => {
  const disposition = `attachment; filename="svdt-preview-${before}-${after}.json"`;
  downloadPreview.mockResolvedValue(
    new Response('{"changes":[]}', { headers: { 'Content-Disposition': disposition } }),
  );
  const response = await read();
  expect(downloadPreview).toHaveBeenCalledWith('owner', before, after, {
    jurisdiction: 'us',
    taxYear: 2025,
    methods: { default: 'HIFO' },
    timeZone: 'America/New_York',
    priceSnapshotId: 'prices',
    openingBalanceId: 'opening',
  });
  expect(response.headers.get('Content-Disposition')).toBe(disposition);
  expect(await response.text()).toBe('{"changes":[]}');
});

it('returns a stale preview error without attaching a file', async () => {
  downloadPreview.mockRejectedValue(new ApiError(409, 'report_changed', 'stale'));
  const response = await read();
  expect(response.status).toBe(409);
  expect(response.headers.get('Content-Disposition')).toBeNull();
  expect(await response.text()).toBe(t('en').report.previewStale);
});

it('rejects a partial result from a backend that ignores the export option', async () => {
  downloadPreview.mockResolvedValue(Response.json({ changes: [], nextOffset: 50 }));
  const response = await read();
  expect(response.status).toBe(502);
  expect(response.headers.get('Content-Disposition')).toBeNull();
});
