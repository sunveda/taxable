import type { DisposalPreview } from '@svdt/tax-engine';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { SaleComparison } from './form';
import { saleCopy } from './copy';

vi.mock('./action', () => ({ estimateSale: vi.fn() }));

const standard: DisposalPreview = {
  hypothetical: true,
  replayedTrades: 0,
  asOf: '2025-11-04T12:00:00Z',
  jurisdiction: 'us',
  taxYear: 2025,
  costBasisMethod: 'FIFO',
  reportingCurrency: 'USD',
  timeZone: 'America/New_York',
  accountId: 'example',
  asset: 'BTC',
  quantity: '1',
  proceeds: '100',
  sellingCosts: '5',
  costBasis: '195',
  gain: '-100',
  holdingPeriodGains: { short: '-100', long: null, unknown: null },
  basisShortfall: false,
  lines: [],
  issues: [],
};
const selected: DisposalPreview = {
  ...standard,
  replayedTrades: 1,
  costBasis: '95',
  gain: '0',
  holdingPeriodGains: { short: null, long: '0', unknown: null },
};

it.each(['en', 'ja'] as const)('distinguishes a zero gain from an absent term in %s', (lang) => {
  const tr = saleCopy(lang);
  const html = renderToStaticMarkup(
    <SaleComparison selected={selected} standard={standard} difference="100" lang={lang} />,
  );
  expect(html).toContain(tr.withSelections);
  expect(html).toContain(tr.withoutSelections);
  expect(html).toContain(tr.difference);
  expect(html).toContain('<strong>100 USD</strong>');
  expect(html).toContain(tr.short + '</th><td>—</td><td>-100</td>');
  expect(html).toContain(tr.long + '</th><td>0</td><td>—</td>');
  expect(html).not.toContain(tr.unknown);
  expect(html).not.toContain(tr.comparisonWarning);
});

it('surfaces an uncovered quantity even when only the collapsed comparison has one', () => {
  const tr = saleCopy('en');
  const html = renderToStaticMarkup(
    <SaleComparison
      selected={selected}
      standard={{ ...standard, basisShortfall: true }}
      difference="100"
      lang="en"
    />,
  );
  expect(html.split('<details')[0]).toContain(tr.comparisonWarning);
  expect(html).toContain(tr.shortfall);
});
