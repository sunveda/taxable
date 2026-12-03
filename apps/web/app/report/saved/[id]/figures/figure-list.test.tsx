import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { calculate } from '@svdt/tax-engine';
import { getRulePack } from '@svdt/rule-packs';
import { FigureList } from './figure-list';
import type { Calculation } from '../../../../../lib/api-types';

it('keeps recorded zero disposal subtotals reachable from an income-only archive', () => {
  const result = calculate({
    rulePack: getRulePack('jp'),
    taxYear: 2025,
    events: [
      {
        kind: 'income',
        incomeType: 'staking',
        id: 'reward',
        accountId: 'wallet',
        timestamp: '2025-03-01T00:00:00Z',
        received: { asset: 'ETH', quantity: '1', value: { amount: '10000', currency: 'JPY' } },
      },
    ],
  });
  const report: Calculation = JSON.parse(JSON.stringify(result));
  const props = {
    report,
    pathname: '/report/saved/example/figures',
    lang: 'en',
    offset: 0,
  } as const;
  const initial = renderToStaticMarkup(<FigureList {...props} />);
  expect(initial).toContain('section=income');
  expect(initial).toContain('section=disposals');
  const disposals = renderToStaticMarkup(<FigureList {...props} section="disposals" />);
  for (const label of ['Proceeds', 'Selling costs', 'Cost basis', 'Gain']) {
    expect(disposals).toContain('aria-label="' + label + ' · 0 JPY"');
  }
});

it('gives each amount on later pages a focus target at its original report index', () => {
  const result = calculate({
    rulePack: getRulePack('jp'),
    taxYear: 2025,
    events: Array.from({ length: 27 }, (_, index) => ({
      kind: 'income',
      incomeType: 'staking',
      id: 'reward-' + index,
      accountId: 'wallet',
      timestamp: '2025-03-01T00:00:00Z',
      received: { asset: 'ETH', quantity: '1', value: { amount: '10000', currency: 'JPY' } },
    })),
  });
  const report: Calculation = JSON.parse(JSON.stringify(result));
  const markup = renderToStaticMarkup(
    <FigureList report={report} section="income" offset={25} lang="en" pathname="/figures" />,
  );
  for (const path of ['/summary/incomeTotal', '/summary/income/staking']) {
    expect(markup).toContain(
      '<a id="figure-' +
        path +
        '" href="/figures?path=' +
        encodeURIComponent(path) +
        '&amp;listOffset=25"',
    );
  }
  for (const index of [25, 26]) {
    for (const field of ['value', 'quantity']) {
      const path = '/income/' + index + '/' + field;
      expect(markup).toContain(
        '<a id="figure-' + path + '" href="/figures?path=' + encodeURIComponent(path) + '"',
      );
    }
  }
  expect(markup).not.toContain('id="figure-/income/0/');
});
