import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { Holdings } from './holdings';
import type { Holding } from '../../lib/api-types';

const row: Holding = {
  asset: 'BTC',
  method: 'FIFO',
  accountId: 'A & B',
  quantity: '1',
  costBasis: '10',
};
const render = (holdings: Holding[], lang: 'en' | 'ja' = 'en') =>
  renderToStaticMarkup(
    <Holdings
      calc={{ holdings, reportingCurrency: 'USD', taxYear: 2025, timeZone: 'America/Los_Angeles' }}
      lang={lang}
    />,
  );
it('retains the wallet and exact asset ID on the year-end history link', () => {
  const html = render([row]);
  expect(html).toContain(
    '/transactions?asset=BTC&amp;wallet=A+%26+B&amp;throughYear=2025&amp;timeZone=America%2FLos_Angeles',
  );
  expect(html).toContain('Review BTC transactions in A &amp; B');
  expect(html).toContain('through the end of this report year');
});
it('links a pooled holding across all wallets without rewriting its asset identifier', () => {
  const html = render([{ ...row, asset: 'eip155:1/erc20:0xAbC', accountId: null }], 'ja');
  expect(html).toContain(
    'href="/transactions?asset=eip155%3A1%2Ferc20%3A0xAbC&amp;throughYear=2025&amp;timeZone=America%2FLos_Angeles"',
  );
  expect(html).toContain('全ウォレット');
  expect(html).toContain('年末まで');
});
it('omits the history hint when the report has no balances', () => {
  expect(render([])).not.toContain('through the end of this report year');
});
