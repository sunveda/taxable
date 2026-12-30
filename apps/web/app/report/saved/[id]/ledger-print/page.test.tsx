import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect, beforeEach, vi } from 'vitest';
import LedgerPrint from './page';

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation: download }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en', taxYear: 2026, jurisdiction: 'jp' }),
}));

const id = 'c'.repeat(64);
const line = {
  part: 'I',
  description: '1 XYZ',
  dateAcquired: 'VARIOUS',
  dateSold: '2025-06-01',
  disposalId: 'first',
  proceeds: '3.30',
  costBasis: '3.51',
  gain: '-0.21',
};
const sale = {
  ...line,
  description: '1 TEST',
  part: 'II',
  disposalId: 'second',
  proceeds: '10',
  costBasis: '8',
  gain: '2',
};
const summary = {
  model: 'us_capital_gains',
  form8949: [sale, line],
  form8949Totals: {
    partI: { proceeds: '3.3', costBasis: '3.51', gain: '-0.21' },
    partII: { proceeds: '10', costBasis: '8', gain: '2' },
  },
};
const saved = {
  provenance: { reportId: id },
  disposals: [{ id: 'first' }, { id: 'second' }],
  summary,
  issues: [{ message: 'private-issue' }],
  taxYear: 2025,
  reportingCurrency: 'USD',
  rulePack: { id: 'us' },
  reconciliation: { statementId: 'private-broker' },
};
const render = async (report: unknown, key = id) => {
  download.mockResolvedValueOnce(Response.json(report));
  return renderToStaticMarkup(await LedgerPrint({ params: Promise.resolve({ id: key }) }));
};
beforeEach(() => {
  download.mockReset();
});

it('uses the verified owner-scoped snapshot and keeps original line numbers after grouping', async () => {
  const html = await render(saved);
  expect(download).toHaveBeenCalledExactlyOnceWith('owner', id, true);
  expect(html).toContain('Print or save as PDF');
  expect(html).toContain('2025');
  expect(html).not.toContain('2026');
  expect(html).toContain('VARIOUS');
  expect(html).toContain('Draft');
  expect(html).not.toContain('private-');
  expect(html).toMatch(/2<\/th><td>[^]*?1 XYZ/);
  expect(html.indexOf('1 XYZ')).toBeLessThan(html.indexOf('1 TEST'));
  expect(html.match(/-0\.21<\/a>/g)).toHaveLength(2);
  expect(html.match(/class="worksheet-paper">-0\.21</g)).toHaveLength(2);
  for (const path of ['/summary/form8949/1/gain', '/summary/form8949Totals/partII/costBasis']) {
    expect(html).toContain('id="worksheet-' + path + '"');
    expect(html).toContain(
      '/report/saved/' + id + '/figures?path=' + encodeURIComponent(path) + '&amp;worksheet=1',
    );
  }
});

it('includes all rows beyond a list page and a zero total for the empty part', async () => {
  const form8949 = Array.from({ length: 31 }, (_, i) => ({ ...line, disposalId: String(i) }));
  const html = await render({
    ...saved,
    disposals: form8949.map((l) => ({ id: l.disposalId })),
    summary: {
      ...summary,
      form8949,
      form8949Totals: {
        partI: { proceeds: '102.3', costBasis: '108.81', gain: '-6.51' },
        partII: { proceeds: '0', costBasis: '0', gain: '0' },
      },
    },
  });
  expect(html.match(/1 XYZ/g)).toHaveLength(31);
  expect(html).toContain('102.30');
  expect(html).toContain('-6.51');
  expect(html).toContain('Part total (0)');
});

it('withholds printing when the identity, scope, ledger coverage or arithmetic is inconsistent', async () => {
  for (const bad of [
    { ...saved, provenance: { reportId: 'x' } },
    { ...saved, rulePack: { id: 'jp' } },
    { ...saved, reportingCurrency: 'JPY' },
    { ...saved, summary: { ...summary, form8949: undefined } },
    { ...saved, summary: { ...summary, form8949Totals: undefined } },
    { ...saved, disposals: [{ id: 'first' }] },
    ...[
      { disposalId: 'second' },
      { part: 'III' },
      { dateSold: '2025-02-30' },
      { costBasis: '3.5101' },
      { gain: '-0.20' },
      { gain: '0', costBasis: '3.30' },
    ].map((patch) => ({
      ...saved,
      summary: { ...summary, form8949: [sale, { ...line, ...patch }] },
    })),
  ]) {
    const html = await render(bad);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('<table');
    expect(html).not.toContain('Print or save');
  }
});

it('never requests malformed IDs and handles unconfirmed downloads', async () => {
  const params = Promise.resolve({ id: '../bad' });
  expect(renderToStaticMarkup(await LedgerPrint({ params }))).toContain('role="alert"');
  expect(download).not.toHaveBeenCalled();
  download.mockRejectedValueOnce(new Error('private'));
  const html = renderToStaticMarkup(await LedgerPrint({ params: Promise.resolve({ id }) }));
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('private');
});

const gains = {
  ...summary,
  shortTerm: { gain: '-0.214' },
  longTerm: { gain: '2.003' },
};
const disposals = [
  { id: 'first', term: 'short', gain: '-0.214' },
  { id: 'second', term: 'long', gain: '2.003' },
];

it('compares gains by disposal identity and preserves sub-cent differences on both sides of zero', async () => {
  const html = await render({ ...saved, summary: gains, disposals });
  expect(html).toContain('Compare gains by holding period');
  for (const [bucket, gain, delta] of [
    ['shortTerm', '-0.214', '0.004'],
    ['longTerm', '2.003', '-0.003'],
  ] as const) {
    const path = '/summary/' + bucket + '/gain';
    expect(html).toContain('id="worksheet-' + path + '"');
    expect(html).toContain('path=' + encodeURIComponent(path) + '&amp;worksheet=1');
    expect(html).toContain('>' + gain + '</a>');
    expect(html).toContain('<dd>' + delta + '</dd>');
  }
  expect(html).toContain('<dd>-0.21</dd>');
  expect(html).toContain('<dd>2.00</dd>');
});

it('keeps the engine short-term default for unclassified terms and a zero for an empty part', async () => {
  const html = await render({
    ...saved,
    disposals: [{ id: 'first', term: null, gain: '-0.21' }],
    summary: {
      ...gains,
      shortTerm: { gain: '-0.21' },
      longTerm: { gain: '0' },
      form8949: [line],
      form8949Totals: {
        partI: summary.form8949Totals.partI,
        partII: { proceeds: '0', costBasis: '0', gain: '0' },
      },
    },
  });
  expect(html).toContain('worksheet-/summary/shortTerm/gain');
  expect(html).toContain('worksheet-/summary/longTerm/gain');
  expect(html).toContain('<dd>0.00</dd>');
});

it('omits both comparisons on missing totals, wrong source IDs per part or inconsistent disposal sums', async () => {
  for (const patch of [
    { summary },
    { summary: { ...gains, longTerm: { gain: '2' } } },
    { disposals: [{ ...disposals[0], gain: 0 }, disposals[1]] },
    { disposals: [{ ...disposals[0], term: 'other' }, disposals[1]] },
    {
      disposals: [
        { ...disposals[0], id: 'second' },
        { ...disposals[1], id: 'first' },
      ],
    },
    { disposals: [disposals[0], { ...disposals[1], gain: '2.004' }] },
  ]) {
    const html = await render({ ...saved, summary: gains, disposals, ...patch });
    expect(html).toContain('Only ledger totals are shown');
    expect(html).not.toContain('worksheet-/summary/shortTerm');
    expect(html).not.toContain('worksheet-/summary/longTerm');
    expect(html).toContain('Part total (1)');
  }
});
