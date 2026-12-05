import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import SavedFigures from './page';

const { downloadSavedCalculation, savedSource } = vi.hoisted(() => ({
  downloadSavedCalculation: vi.fn(),
  savedSource: vi.fn(),
}));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation, savedSource }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));

const id = 'a'.repeat(64);
const event = 'canonical:vault:rx&1';
const report = {
  provenance: { reportId: id },
  correctionSourceEventIds: [event],
  summary: {},
  disposals: [],
  income: [],
  expenses: [],
  lots: [],
};
const source = {
  eventId: event,
  sha256: 'b'.repeat(64),
  filename: 'initial.csv',
  sourceRows: { header: ['amount'], rows: [{ line: 7, fields: ['0.98765'] }] },
};
const page = async (selection?: string) =>
  renderToStaticMarkup(
    await SavedFigures({
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve(
        selection === undefined ? { section: 'lots', offset: '25' } : { event: selection },
      ),
    }),
  );
beforeEach(() => {
  downloadSavedCalculation.mockReset().mockResolvedValue(Response.json(report));
  savedSource.mockReset().mockResolvedValue(source);
});

it('lists preview and download links without reading source files', async () => {
  const html = await page();
  expect(html).toContain(
    'section=lots&amp;offset=25&amp;event=canonical%3Avault%3Arx%261#correction-rows',
  );
  expect(html).toContain('eventId=canonical%3Avault%3Arx%261&amp;version=2');
  expect(savedSource).not.toHaveBeenCalled();
});

it('loads the selected archived correction and renders its original cells and checksum', async () => {
  const html = await page(event);
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', id, true);
  expect(savedSource).toHaveBeenCalledWith('owner', id, event);
  for (const text of [
    'aria-current="location"',
    source.filename,
    '0.98765',
    source.sha256,
    'scope="row">7<',
  ])
    expect(html).toContain(text);
});

it('withholds unrelated or mismatched correction sources', async () => {
  expect(await page('other')).toContain('role="alert"');
  expect(savedSource).not.toHaveBeenCalled();
  downloadSavedCalculation.mockResolvedValue(Response.json(report));
  savedSource.mockResolvedValue({ ...source, eventId: 'other' });
  const html = await page(event);
  expect(html).toContain('role="alert"');
  expect(html).not.toContain(source.filename);
});
