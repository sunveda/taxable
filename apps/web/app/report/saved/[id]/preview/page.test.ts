import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError } from '../../../../../lib/api-types';
import { saveReplayedReport } from '../../actions';
import PreviewReport from './page';

const { session, backend, download, preview, calculate } = vi.hoisted(() => ({
  session: vi.fn(),
  backend: vi.fn(),
  download: vi.fn(),
  preview: vi.fn(),
  calculate: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({ getBackend: backend }));
vi.mock('../../../../../lib/session', () => ({ getSession: session }));
vi.mock('../../../../../lib/data', () => ({
  workspaceReportRequest: () => ({
    jurisdiction: 'us',
    taxYear: 2025,
    methods: { default: 'FIFO' },
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(to);
  },
}));
vi.mock('../../../../submit-button', () => ({ SubmitButton: () => 'Save this report' }));

const id = 'a'.repeat(64),
  after = 'b'.repeat(64);
const choices = [
  {
    eventId: 'sale',
    reference: 'private-reference',
    asset: 'BTC',
    accountId: 'wallet',
    lots: [{ lotId: 'lot', quantity: '1' }],
  },
];
const saved = {
  provenance: { reportId: id },
  taxYear: 2025,
  rulePack: { id: 'us' },
  summary: { model: 'us_capital_gains' },
  timeZone: 'America/New_York',
  specificIdentifications: choices,
};
const selection = {
  userId: 'owner',
  jurisdiction: 'us',
  taxYear: 2025,
  lang: 'en',
  timeZone: null,
  openingIds: { USD: null },
  priceId: null,
};
const api = {
  mode: 'api',
  readOnly: false,
  downloadSavedCalculation: download,
  previewReport: preview,
  calculate,
};
const report = {
  before: id,
  after,
  changedInputs: ['ledger'],
  totalChanges: 51,
  changes: [],
  nextOffset: 50,
  lotSelections: { before: 1, after: 1, unchanged: true },
};
const page = async (query: Record<string, string | string[]> = { lots: 'saved' }) =>
  renderToStaticMarkup(
    await PreviewReport({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) }),
  );
function form() {
  const fields = new FormData();
  fields.set('source', id);
  fields.set('reportId', after);
  return fields;
}
beforeEach(() => {
  vi.resetAllMocks();
  backend.mockReturnValue(api);
  session.mockResolvedValue(selection);
  download.mockImplementation(async () => Response.json(saved));
  preview.mockResolvedValue(report);
  calculate.mockResolvedValue({ ...saved, provenance: { reportId: after } });
});

it('shows both calculation zones from the pinned preview and never links an unsaved candidate', async () => {
  const before = {
    jurisdiction: 'us',
    taxYear: 2025,
    timeZone: 'America/New_York',
    reportingCurrency: 'USD',
  };
  preview.mockResolvedValueOnce({
    ...report,
    periods: { before, after: { ...before, timeZone: 'America/Los_Angeles' } },
  });
  session.mockResolvedValueOnce({ ...selection, timeZone: 'America/Los_Angeles' });
  const html = await page({ offset: '50', after });
  expect(html).toContain('Active workspace · United States · Tax year 2025 · America/Los_Angeles');
  expect(html).toContain('Before report · United States · Tax year 2025 · America/New_York · USD');
  expect(html).toContain(
    'Current calculation · United States · Tax year 2025 · America/Los_Angeles · USD',
  );
  expect(html).toContain('The reporting time zone changed');
  expect(html).not.toContain('/report/saved/' + after + '/download');
  expect(html).not.toContain('different jurisdictions');
  expect(download).not.toHaveBeenCalled();
  const legacy = await page({});
  expect(legacy).not.toContain('The reporting time zone changed');
  expect(legacy).not.toContain('Current calculation ·');
});

it('explains the effect of a standard comparison and offers a separate schedule replay', async () => {
  preview.mockResolvedValue({
    ...report,
    lotSelections: { before: 1, after: 0, unchanged: false },
  });
  const html = await page({});
  expect(download).not.toHaveBeenCalled();
  expect(preview.mock.calls[0]![2]).not.toHaveProperty('specificIdentifications');
  expect(html).toContain('excludes the saved lot selections');
  expect(html).toContain('/preview?lots=saved');
  expect(html).toContain('1 → 0');
  expect(html).toContain(`href="/report/saved/${id}/preview/download?after=${after}"`);
});
it('checks the source and retains the pinned ID and replay mode across comparison pages', async () => {
  const html = await page();
  expect(download).toHaveBeenCalledWith('owner', id, true);
  expect(html).toContain('All saved lot selections were applied');
  expect(html).toContain('name="source"');
  expect(html).toContain('after=' + after + '&amp;lots=saved&amp;offset=50#changed-outputs');
  expect(html).not.toContain('private-reference');
  const second = await page({ lots: 'saved', after, offset: '50' });
  expect(second).toContain('lots=saved&amp;offset=0#changed-outputs');
  expect(second).toContain(
    `href="/report/saved/${id}/preview/download?after=${after}&amp;lots=saved"`,
  );
  expect(preview).toHaveBeenLastCalledWith(
    'owner',
    id,
    expect.objectContaining({ specificIdentifications: choices }),
    '50',
    after,
  );
  preview.mockRejectedValueOnce(new ApiError(409, 'report_changed', 'secret'));
  const stale = await page({ lots: 'saved', after, offset: '50' });
  expect(stale).toContain('/preview?lots=saved');
  expect(stale).not.toContain('secret');
  expect(stale).not.toContain('/preview/download');
  expect(stale).not.toContain('Save this report');
});
it('blocks old or changed comparisons even when counts match and hides the save action', async () => {
  for (const variant of [
    { before: after },
    { after: id },
    { lotSelections: undefined },
    { lotSelections: { before: 1, after: 1, unchanged: false } },
    { lotSelections: { before: 2, after: 2, unchanged: true } },
  ]) {
    preview.mockResolvedValueOnce({ ...report, ...variant });
    const html = await page({ lots: 'saved', after });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Save this report');
    expect(html).not.toContain('/preview/download');
  }
});
it('refuses invalid query, mismatched scope and read-only use without a fallback calculation', async () => {
  for (const lots of ['invalid', ['saved', 'saved']])
    expect(await page({ lots })).toContain('role="alert"');
  backend.mockReturnValueOnce({ ...api, readOnly: true });
  expect(await page()).toContain('role="alert"');
  expect(download).not.toHaveBeenCalled();
  for (const changes of [{ taxYear: 2024 }, { jurisdiction: 'jp' }, { timeZone: 'Asia/Tokyo' }]) {
    session.mockResolvedValueOnce({ ...selection, ...changes });
    expect(await page()).toContain('role="alert"');
  }
  expect(preview).not.toHaveBeenCalled();
});
it('uses only the verified selections on save and rejects a stale or missing confirmation', async () => {
  const fields = form();
  fields.set('specificIdentifications', 'ignored');
  await expect(saveReplayedReport(fields)).rejects.toThrow('/report/saved?saved=' + after);
  expect(download).toHaveBeenCalledWith('owner', id, true);
  expect(calculate).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({ archiveReportId: after, specificIdentifications: choices }),
  );
  calculate
    .mockResolvedValueOnce(saved)
    .mockResolvedValueOnce({ provenance: { reportId: after } })
    .mockRejectedValueOnce(new ApiError(409, 'report_changed', 'sensitive'));
  for (let i = 0; i < 3; i++)
    await expect(saveReplayedReport(form())).rejects.toThrow('/report/saved?error=changed');
});
it('does not save on ambiguous IDs, lost access, or a missing schedule', async () => {
  const fields = form();
  fields.append('source', id);
  await expect(saveReplayedReport(fields)).rejects.toThrow('/report/saved?error=archive');
  expect(download).not.toHaveBeenCalled();
  download
    .mockRejectedValueOnce(new Error('private'))
    .mockResolvedValueOnce(Response.json({ ...saved, specificIdentifications: [] }));
  for (let i = 0; i < 2; i++)
    await expect(saveReplayedReport(form())).rejects.toThrow('/report/saved?error=changed');
  expect(calculate).not.toHaveBeenCalled();
});

it('recovers to the last replay page with the same candidate and schedule', async () => {
  preview.mockResolvedValueOnce({ ...report, changes: [], totalChanges: 101, nextOffset: null });
  const html = await page({ lots: 'saved', after, offset: '999' });
  expect(html).toContain(
    'after=' +
      after +
      '&amp;lots=saved&amp;offset=100#changed-outputs">Go to the last page of changes',
  );
  expect(html).not.toContain('Previous changes');
});

it('requires a pinned candidate for every numbered jump and retains saved lot selections', async () => {
  await page({ change: '1' });
  await page({ change: '51', after, offset: '0' });
  expect(preview).not.toHaveBeenCalled();
  preview.mockResolvedValue({
    ...report,
    nextOffset: null,
    changes: [{ change: 'added', path: '/new', after: '3' }],
  });
  const html = await page({ lots: 'saved', change: '51', after });
  expect(preview).toHaveBeenCalledWith(
    'owner',
    id,
    expect.objectContaining({ specificIdentifications: choices }),
    '50',
    after,
  );
  expect(html).toContain('name="lots" value="saved"');
  expect(html).toContain('name="after" value="' + after + '"');
  expect(html).toContain('id="selected-change"');
  expect(html).toContain('lots=saved&amp;offset=0#changed-outputs');
  preview.mockRejectedValueOnce(new ApiError(409, 'report_changed', 'secret'));
  const stale = await page({ lots: 'saved', change: '51', after });
  expect(stale).not.toContain('name="change"');
  expect(stale).not.toContain('name="source"');
});
