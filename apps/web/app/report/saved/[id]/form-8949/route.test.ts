import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFArray, PDFRawStream, PDFName } from 'pdf-lib';
import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from './route';
import { GET as schedule } from '../schedule-d/route';
import { scheduleTotals } from '../schedule-d/totals';

const { download, mode } = vi.hoisted(() => ({ download: vi.fn(), mode: { value: 'api' } }));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: mode.value, downloadSavedCalculation: download }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en' }),
}));
const id = 'c'.repeat(64);
beforeEach(() => {
  download.mockReset();
  mode.value = 'api';
});

function fixture() {
  const boxes = [...Array<string>(12).fill('G'), 'H', 'J', 'K', 'I', 'L'];
  const statementId = '00000000-1111-4222-b333-444444444444';
  const entries = boxes.map((box, index) => ({
    sourceLine: index + 2,
    status: 'draft',
    disposalId: 'private-' + index,
    columns: {
      box,
      description: '1 ASSET' + index,
      dateSold: '2025-12-04',
      dateAcquired: 'GHI'.includes(box) ? '2025-02-02' : '2023-03-02',
      proceeds: '4.20',
      costBasis: '4.39',
      gain: '-0.19',
      adjustment: null,
      adjustmentCode: null,
    },
  }));
  return {
    provenance: { reportId: id },
    taxYear: 2025,
    rulePack: { id: 'us' },
    reportingCurrency: 'USD',
    summary: { model: 'us_capital_gains' },
    issues: [] as object[],
    reconciliation: {
      statementId,
      accountName: 'private-account',
      lines: entries
        .slice(0, 15)
        .map((row) => ({ sourceLine: row.sourceLine, disposalIds: [row.disposalId] })),
      form8949Worksheet: { status: 'available', entries: entries.slice(0, 15) },
    },
    unreportedSalesWorksheet: {
      accountName: 'private-account',
      statementIds: [statementId],
      entries: entries.map((row, index) => (index >= 15 ? row : { ...row, status: 'reported' })),
    },
    disposals: entries.map((row) => ({
      id: row.disposalId,
      accountId: 'private-account',
      term: 'GHI'.includes(row.columns.box) ? 'short' : 'long',
    })),
  };
}
const request = (report: ReturnType<typeof fixture>, query = '', key = id, route = GET) => {
  download.mockResolvedValueOnce(Response.json(report));
  return route(
    new Request(
      'http://localhost/report/saved/' +
        key +
        (route === schedule ? '/schedule-d' : '/form-8949') +
        query,
    ),
    {
      params: Promise.resolve({ id: key }),
    },
  );
};

async function inspect(res: Response) {
  const doc = await PDFDocument.load(await res.arrayBuffer());
  expect(doc.catalog.has(PDFName.of('AcroForm'))).toBe(false);
  expect(doc.catalog.has(PDFName.of('OpenAction'))).toBe(false);
  return doc.getPages().map((page) => {
    expect(page.node.Annots()?.size() ?? 0).toBe(0);
    const streams = page.node.Contents();
    if (!(streams instanceof PDFArray)) throw Error('Expected page streams');
    const stream = streams.lookup(0, PDFRawStream);
    const commands = inflateSync(stream.getContents()).toString('ascii');
    return Array.from(commands.matchAll(/<([A-F0-9]+)> Tj/g), (m) =>
      Buffer.from(m[1]!, 'hex').toString('ascii'),
    );
  });
}
it('exports distinct parts and boxes in order, with page-only totals and no internal identifiers', async () => {
  const res = await request(fixture());
  expect(res.status).toBe(200);
  expect(download).toHaveBeenCalledExactlyOnceWith('owner', id, true);
  expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  expect(res.headers.get('Content-Type')).toBe('application/pdf');
  expect(res.headers.get('Content-Disposition')).toContain('svdt-2025-form-8949-DRAFT.pdf');
  const pages = await inspect(res);
  expect(pages).toHaveLength(7);
  expect(pages.map((row) => row[1])).toEqual(
    [...'GGHIJKL'].map((box, index) => 'Box ' + box + '   /   ' + (index + 1) + ' of 7'),
  );
  for (const p of pages) {
    expect(p[0]).toContain('DO NOT FILE');
    expect(p.join('')).not.toMatch(/private-|00000000-1111|cccccccc/);
  }
  expect(pages[0]?.slice(-4, -1)).toEqual(['46.20', '48.29', '-2.09']);
  expect(pages[1]?.slice(-4, -1)).toEqual(['4.20', '4.39', '-0.19']);
  expect(pages[1]?.slice(2, 5)).toEqual(['1 ASSET11', '02/02/2025', '12/04/2025']);
  expect(pages.flat().filter((s) => s.startsWith('1 ASSET'))).toHaveLength(17);
});
it('prints one grouped broker entry for multiple lots and keeps the entire description', async () => {
  const r = fixture();
  const c = r.reconciliation.form8949Worksheet.entries[0]!.columns;
  c.description = 'X'.repeat(60);
  c.dateAcquired = 'VARIOUS';
  r.disposals.push({ ...r.disposals[0]!, id: 'extra' });
  r.reconciliation.lines[0]!.disposalIds.push('extra');
  r.unreportedSalesWorksheet.entries.push({
    ...r.unreportedSalesWorksheet.entries[0]!,
    disposalId: 'extra',
  });
  const pages = await inspect(await request(r));
  expect(pages[0]?.slice(2, 5)).toEqual(['X'.repeat(30), 'X'.repeat(30), 'VARIOUS']);
});
it.each([
  'age',
  'currency',
  'issue',
  'missing',
  'proposal',
  'negative',
  'pending',
  'unmatched',
  'invalid date',
  'control',
  'non-ASCII',
  'wide',
  'totals',
  'arithmetic',
  'duplicate',
])('withholds the full file for %s', async (reason) => {
  const r = fixture();
  const entry = r.reconciliation.form8949Worksheet.entries[0]!;
  const sale = r.unreportedSalesWorksheet.entries.at(-1)!;
  switch (reason) {
    case 'age':
      r.taxYear = 2026;
      break;
    case 'currency':
      r.reportingCurrency = 'JPY';
      break;
    case 'issue':
      r.issues.push({ message: 'private' });
      break;
    case 'missing':
      r.disposals.push({ term: 'long', accountId: 'other', id: 'other' });
      break;
    case 'proposal':
      entry.status = 'verify_basis_correction';
      Object.assign(entry.columns, { adjustmentCode: 'B', adjustment: '0.10', gain: '-0.09' });
      break;
    case 'negative':
      entry.columns.costBasis = '-0.01';
      entry.columns.gain = '4.21';
      break;
    case 'pending':
      sale.status = 'awaiting_confirmation';
      break;
    case 'unmatched':
      sale.status = 'reported';
      break;
    case 'invalid date':
      sale.columns.dateSold = '2025-02-29';
      break;
    case 'control':
      sale.columns.description = '1 token\nnext';
      break;
    case 'non-ASCII':
      sale.columns.description = '1 円';
      break;
    case 'wide':
      sale.columns.description = 'A'.repeat(61);
      break;
    case 'totals':
      for (const row of r.reconciliation.form8949Worksheet.entries)
        Object.assign(row.columns, {
          proceeds: '99999999999.99',
          costBasis: '99999999999.99',
          gain: '0.00',
        });
      break;
    case 'arithmetic':
      entry.columns.gain = '0.00';
      break;
    case 'duplicate':
      r.reconciliation.lines[0]!.disposalIds.push('private-1');
      break;
  }
  for (const route of [GET, schedule]) {
    const res = await request(r, '', id, route);
    expect(res.status).toBe(422);
    expect(res.headers.get('Content-Disposition')).toBeNull();
    expect(await res.text()).not.toContain('private');
  }
});
it('refuses filtered requests, demo mode, malformed IDs and unrelated archives', async () => {
  expect((await request(fixture(), '?box=G')).status).toBe(400);
  expect((await request(fixture(), '', 'bad')).status).toBe(404);
  mode.value = 'demo';
  expect((await request(fixture())).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  mode.value = 'api';
  download.mockReset();
  const wrong = fixture();
  wrong.provenance.reportId = 'd'.repeat(64);
  expect((await request(wrong)).status).toBe(404);
});

it('transfers all six box totals without exposing descriptions or adding overall gains', async () => {
  const res = await request(fixture(), '', id, schedule);
  expect(res.status).toBe(200);
  expect(download).toHaveBeenCalledExactlyOnceWith('owner', id, true);
  expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  expect(res.headers.get('Content-Type')).toBe('application/pdf');
  expect(res.headers.get('Content-Disposition')).toContain('svdt-2025-schedule-d-DRAFT.pdf');
  const pages = await inspect(res);
  expect(pages).toHaveLength(1);
  const fields = pages[0]!;
  expect(fields[0]).toContain('DIGITAL ASSET SUBTOTALS ONLY');
  expect(fields[0]).toContain('DO NOT FILE');
  expect(fields.at(-1)).toContain('Blank fields');
  expect(fields.slice(1, -1)).toEqual([
    '50.40',
    '52.68',
    '-2.28',
    ...Array<string[]>(5).fill(['4.20', '4.39', '-0.19']).flat(),
  ]);
  expect(fields.join(' ')).not.toMatch(/private|ASSET\d/);
});
it('preserves zero while omitting empty boxes, and rejects combined overflow and arithmetic drift', () => {
  const totals = { proceeds: '99999999999.99', costBasis: '99999999999.99', gain: '0.00' };
  const page = { box: 'L' as const, lines: [], totals };
  const rows = scheduleTotals([page, page]);
  expect(rows?.size).toBe(1);
  expect(rows?.get('10')).toEqual({
    proceeds: '199999999999.98',
    costBasis: '199999999999.98',
    gain: '0.00',
  });
  expect(scheduleTotals(Array<typeof page>(11).fill(page))).toBeNull();
  expect(scheduleTotals([{ ...page, totals: { ...totals, gain: '0.01' } }])).toBeNull();
  expect(scheduleTotals([])).toBeNull();
});
it('requires the full, owner-verified saved report for the Schedule D transfer', async () => {
  expect((await request(fixture(), '?line=1b', id, schedule)).status).toBe(400);
  expect((await request(fixture(), '', 'bad', schedule)).status).toBe(404);
  mode.value = 'demo';
  expect((await request(fixture(), '', id, schedule)).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  mode.value = 'api';
  download.mockReset();
  const wrong = fixture();
  wrong.provenance.reportId = 'a'.repeat(64);
  expect((await request(wrong, '', id, schedule)).status).toBe(404);
});
