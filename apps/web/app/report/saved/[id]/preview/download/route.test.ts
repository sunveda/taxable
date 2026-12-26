import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
import { t } from '../../../../../../lib/i18n';
import { ApiError } from '../../../../../../lib/api-types';

vi.mock('server-only', () => ({}));
const { downloadPreview, downloadSavedCalculation, backend } = vi.hoisted(() => ({
  downloadPreview: vi.fn(),
  downloadSavedCalculation: vi.fn(),
  backend: vi.fn(),
}));
vi.mock('../../../../../../lib/backend', () => ({ getBackend: backend }));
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
const before = 'a'.repeat(64);
const after = 'b'.repeat(64);
const query = 'after=' + after;
const read = (params = query, id = before) =>
  GET(new Request('http://localhost/report/saved/' + id + '/preview/download?' + params), {
    params: Promise.resolve({ id }),
  });
const disposition = `attachment; filename="svdt-preview-${before}-${after}.json"`;
const inputs = {
  jurisdiction: 'us',
  taxYear: 2025,
  methods: { default: 'HIFO' },
  timeZone: 'America/New_York',
  priceSnapshotId: 'prices',
  openingBalanceId: 'opening',
};
const choices = [
  {
    eventId: 'sale',
    accountId: 'account',
    asset: 'BTC',
    reference: 'private',
    lots: [{ lotId: 'lot', quantity: '1' }],
  },
];
const saved = {
  provenance: { reportId: before },
  rulePack: { id: 'us' },
  summary: { model: 'us_capital_gains' },
  taxYear: 2025,
  timeZone: 'America/New_York',
  specificIdentifications: choices,
};
const file = {
  before,
  after,
  nextOffset: null,
  totalChanges: 0,
  changes: [],
  changedInputs: [],
};
const attachment = (body: unknown) =>
  Response.json(body, { headers: { 'Content-Disposition': disposition } });
const api = { mode: 'api', downloadPreview, downloadSavedCalculation };

beforeEach(() => {
  vi.resetAllMocks();
  backend.mockReturnValue(api);
  downloadSavedCalculation.mockImplementation(async () => Response.json(saved));
  downloadPreview.mockImplementation(async () => attachment(file));
});

it('downloads the reviewed preview with current workspace inputs and no saved choices', async () => {
  const response = await read();
  expect(downloadSavedCalculation).not.toHaveBeenCalled();
  expect(downloadPreview).toHaveBeenCalledWith('owner', before, after, inputs);
  expect(response.headers.get('Content-Disposition')).toBe(disposition);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual(file);
});

it('re-reads the verified schedule and exports all pages in order', async () => {
  const changes = Array.from({ length: 71 }, (_, i) => ({
    path: '/' + i,
    change: 'added',
    after: String(i),
  }));
  const full = {
    ...file,
    changes,
    totalChanges: changes.length,
    lotSelections: { before: 1, after: 1, unchanged: true },
  };
  downloadPreview.mockResolvedValueOnce(attachment(full));
  const response = await read(query + '&lots=saved');
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', before, true);
  expect(downloadPreview).toHaveBeenCalledWith('owner', before, after, {
    ...inputs,
    specificIdentifications: choices,
  });
  expect(response.headers.get('Content-Disposition')).toBe(disposition);
  expect(await response.json()).toEqual(full);
});

it('never falls back to the standard calculation when the source cannot be verified', async () => {
  for (const patch of [
    { taxYear: 2024 },
    { timeZone: 'Asia/Tokyo' },
    { provenance: { reportId: after } },
    { specificIdentifications: [] },
  ]) {
    downloadSavedCalculation.mockResolvedValueOnce(Response.json({ ...saved, ...patch }));
    expect((await read(query + '&lots=saved')).status).toBe(409);
  }
  backend.mockReturnValueOnce({ ...api, readOnly: true });
  expect((await read(query + '&lots=saved')).status).toBe(409);
  backend.mockReturnValueOnce({ ...api, mode: 'demo' });
  expect((await read()).status).toBe(404);
  expect(downloadPreview).not.toHaveBeenCalled();
});

it('refuses ambiguous inputs before contacting the backend', async () => {
  for (const params of [
    '',
    query + '&' + query,
    query + '&offset=0',
    query + '&lots=other',
    query + '&lots=saved&lots=saved',
    query + '&extra=x',
  ]) {
    expect((await read(params)).status).toBe(400);
  }
  expect((await read(query, 'invalid')).status).toBe(400);
  expect(backend).not.toHaveBeenCalled();
});

it('rejects an unconfirmed replay even with the expected filename', async () => {
  for (const lotSelections of [
    undefined,
    { before: 1, after: 1, unchanged: false },
    { before: 2, after: 2, unchanged: true },
  ]) {
    downloadPreview.mockResolvedValueOnce(attachment({ ...file, lotSelections }));
    const response = await read(query + '&lots=saved');
    expect(response.status).toBe(502);
    expect(response.headers.has('Content-Disposition')).toBe(false);
  }
});

it('rejects partial, malformed and mismatched results without creating a file', async () => {
  for (const result of [
    Response.json(file),
    Response.json(file, { status: 206, headers: { 'Content-Disposition': disposition } }),
    Response.json(file, { headers: { 'Content-Disposition': disposition.replace(after, before) } }),
    new Response('private', {
      headers: { 'Content-Disposition': disposition, 'Content-Type': 'application/json' },
    }),
    attachment({ ...file, after: before }),
    attachment({ ...file, before: after }),
    attachment({ ...file, nextOffset: 50 }),
    attachment({ ...file, totalChanges: 51 }),
  ]) {
    downloadPreview.mockResolvedValueOnce(result);
    const response = await read();
    expect(response.status).toBe(502);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    expect(await response.text()).not.toContain('private');
  }
});

it('returns a stale preview error without attaching a file', async () => {
  downloadPreview.mockRejectedValue(new ApiError(409, 'report_changed', 'stale'));
  const response = await read();
  expect(response.status).toBe(409);
  expect(response.headers.get('Content-Disposition')).toBeNull();
  expect(await response.text()).toBe(t('en').report.previewStale);
});
