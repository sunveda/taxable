import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect, beforeEach, vi } from 'vitest';
import { calculate } from '@svdt/tax-engine';
import { jp } from '@svdt/rule-packs';
import YenPrint from './page';

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock('../../../../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', downloadSavedCalculation: download }),
}));
vi.mock('../../../../../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', lang: 'en', taxYear: 2026, jurisdiction: 'us' }),
}));
const id = 'e'.repeat(64);
const incomeOnly = calculate({
  rulePack: jp,
  taxYear: 2025,
  events: [
    {
      kind: 'income',
      incomeType: 'staking',
      id: 'private-reward',
      accountId: 'wallet',
      timestamp: '2025-03-01T00:00:00Z',
      received: { asset: 'ETH', quantity: '1', value: { amount: '10000.99', currency: 'JPY' } },
    },
  ],
});
const saved = { ...incomeOnly, provenance: { reportId: id } };
const summary = {
  model: 'jp_miscellaneous_income',
  disposals: { proceeds: '1000.65', costBasis: '1150.7', sellingCosts: '0.48' },
  incomeTotal: '24.65',
  expenses: '1.79',
  reported: {
    revenue: '1025',
    necessaryExpenses: '1152',
    miscellaneousIncome: '-127',
    taxableMiscellaneousIncome: '0',
  },
};
async function render(report: unknown, status = 200) {
  download.mockResolvedValueOnce(Response.json(report, { status }));
  return renderToStaticMarkup(await YenPrint({ params: Promise.resolve({ id }) }));
}
beforeEach(() => {
  download.mockReset();
});

it('uses the verified saved year and links all five inputs even for income alone', async () => {
  const html = await render(saved);
  expect(download).toHaveBeenCalledExactlyOnceWith('owner', id, true);
  expect(html).toContain('2025');
  expect(html).not.toContain('2026');
  expect(html).not.toContain('private-reward');
  expect(html).toContain('10,000.99');
  expect(html).toContain('>10,000<');
  expect(html).toContain('Print or save as PDF');
  for (const key of [
    'disposals/proceeds',
    'disposals/costBasis',
    'disposals/sellingCosts',
    'incomeTotal',
    'expenses',
  ]) {
    expect(html).toContain(
      '/report/saved/' + id + '/figures?path=' + encodeURIComponent('/summary/' + key),
    );
  }
});

it('adds before rounding and preserves a reported loss separately from zero taxable income', async () => {
  const html = await render({ ...saved, summary });
  for (const amount of ['1,025.3', '1,152.97', '1,025', '1,152', '−127', '0'])
    expect(html).toContain('>' + amount + '<');
  expect(html).toContain('cannot be filed');
});

it('returns to the exact archived amount or the original preview, including later pages', async () => {
  const other = 'a'.repeat(64);
  const show = async (path: string | string[], comparison: string | string[]) => {
    download.mockResolvedValueOnce(Response.json({ ...saved, summary }));
    return renderToStaticMarkup(
      await YenPrint({
        params: Promise.resolve({ id }),
        searchParams: Promise.resolve({ path, comparison }),
      }),
    );
  };
  for (const field of [
    'revenue',
    'necessaryExpenses',
    'miscellaneousIncome',
    'taxableMiscellaneousIncome',
  ]) {
    const path = '/summary/reported/' + field;
    for (const origin of ['before', 'after', 'preview', 'replay']) {
      const html = await show(path, origin + ':' + other + ':100');
      const side = origin === 'after' ? 'after' : 'before';
      const route =
        origin === 'preview' || origin === 'replay'
          ? id +
            '/preview?after=' +
            other +
            '&amp;offset=100' +
            (origin === 'replay' ? '&amp;lots=saved' : '')
          : 'compare?before=' +
            (side === 'before' ? id : other) +
            '&amp;after=' +
            (side === 'after' ? id : other) +
            '&amp;offset=100';
      const row = html.split('id="yen-' + field + '"')[1]!.split('</div>')[0];
      expect(row).toContain('Saved report · Japan · Tax year 2025');
      expect(row).toContain('href="/report/saved/' + route + '#changed-' + side + '-' + path + '"');
      expect(html.match(/Back to compared amount/g)).toHaveLength(1);
      const token = encodeURIComponent(['yen', field, origin, other, '100'].join(':'));
      expect(html.match(/worksheet=yen[^"]+/g)).toEqual(Array(5).fill('worksheet=' + token));
    }
  }
  const valid = 'after:' + other + ':100';
  const path = '/summary/reported/revenue';
  for (const bad of [
    [valid],
    valid + ':rounded',
    'after://example.org:0',
    valid + '#fake',
    'after:' + other + ':-1',
  ]) {
    expect(await show(path, bad)).not.toMatch(/Back to compared amount|worksheet=yen/);
  }
  for (const bad of [
    [path],
    path + '/extra',
    '/summary/revenue',
    '/summary/reported/constructor',
  ]) {
    expect(await show(bad, valid)).not.toMatch(/Back to compared amount|worksheet=yen/);
  }
});

it('does not offer print on an inconsistent report or unverified download', async () => {
  for (const patch of [
    { provenance: { reportId: 'x' } },
    { rulePack: { ...jp, version: 'old' } },
    { reportingCurrency: 'USD' },
    { taxYear: 2050 },
    { issues: null },
    { summary: { ...summary, expenses: '1.2e9' } },
    { summary: { ...summary, disposals: undefined } },
    ...[
      { revenue: '1024' },
      { necessaryExpenses: '1151' },
      { miscellaneousIncome: '-128' },
      { taxableMiscellaneousIncome: '-127' },
    ].map((change) => ({ summary: { ...summary, reported: { ...summary.reported, ...change } } })),
  ]) {
    const html = await render({ ...saved, ...patch });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('<dl');
    expect(html).not.toContain('<button');
  }
  expect(await render(saved, 409)).toContain('role="alert"');
});
