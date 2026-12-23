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
  renderToStaticMarkup(<Holdings calc={{ holdings, reportingCurrency: 'USD' }} lang={lang} />);
it('retains the wallet and exact asset ID on the year-end history link', () => {
  const html = render([row]);
  expect(html).toContain('/transactions?asset=BTC&amp;wallet=A+%26+B');
  expect(html).toContain('Review BTC transactions in A &amp; B');
  expect(html).toContain('across all years');
});
it('links a pooled holding across all wallets without rewriting its asset identifier', () => {
  const html = render([{ ...row, asset: 'eip155:1/erc20:0xAbC', accountId: null }], 'ja');
  expect(html).toContain('href="/transactions?asset=eip155%3A1%2Ferc20%3A0xAbC"');
  expect(html).toContain('全ウォレット');
  expect(html).toContain('全期間');
});
it('omits the history hint when the report has no balances', () => {
  expect(render([])).not.toContain('across all years');
});
