import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { Holdings } from './holdings';
import type { Holding, Lot } from '../../lib/api-types';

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
      calc={{
        holdings,
        lots: [],
        transferMatches: [],
        reportingCurrency: 'USD',
        taxYear: 2025,
        timeZone: 'America/Los_Angeles',
      }}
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

const original: Lot = {
  id: 'purchase',
  eventId: 'buy&1',
  asset: 'BTC',
  accountId: 'original',
  origin: 'purchase',
  parentLotId: null,
  acquiredAt: '2025-01-01T01:00:00Z',
  quantity: '4',
  costBasis: '40',
  ruleRefs: [],
};
const moved: Lot = {
  ...original,
  id: 'moved',
  parentLotId: original.id,
  accountId: 'A & B',
  origin: 'transfer',
  eventId: 'transfer',
  quantity: '2',
  costBasis: '20',
  yearEnd: { quantity: '1', costBasis: '10' },
};
const renderLots = (lots: Lot[], lang: 'en' | 'ja' = 'en') =>
  renderToStaticMarkup(
    <Holdings
      lang={lang}
      calc={{
        holdings: [row],
        lots,
        reportingCurrency: 'USD',
        taxYear: 2025,
        timeZone: 'America/Los_Angeles',
        transferMatches: [{ transferId: 'transfer', withdrawalId: 'sent', depositId: 'received' }],
      }}
    />,
  );

it('shows only open balances in this wallet and traces the matched transfer to the original purchase', () => {
  const html = renderLots([
    original,
    moved,
    { ...moved, id: 'elsewhere', accountId: 'A', eventId: 'unrelated' },
  ]);
  expect(html).toContain('BTC in A &amp; B · 1 open lot');
  expect(html).toContain('1 BTC · Cost basis 10 USD');
  expect(html).toContain('Dec 31, 2024');
  const links = Array.from(html.matchAll(/transactions\?eventId=([^"]+)/g), (m) => m[1]);
  expect(links).toEqual(['buy%261', 'sent', 'received']);
  expect(renderLots([original, moved], 'ja')).toContain('年末残高（1ロット）');
});

it('shows precise remaining quantities, opening positions and zero basis without inventing a source', () => {
  const lot = {
    ...moved,
    origin: 'opening_position',
    eventId: null,
    parentLotId: null,
    yearEnd: { quantity: '0.000000000000001', costBasis: '0' },
  };
  const html = renderLots([
    lot,
    { ...lot, id: 'other', yearEnd: { quantity: '0.999999999999999', costBasis: '10' } },
  ]);
  expect(html).toContain('0.000000000000001 BTC · Cost basis 0 USD');
  expect(html).toContain('opening balance');
  expect(html).not.toContain('?eventId=');
});

it('flags ambiguous transfer history and never reconstructs a missing balance on old reports', () => {
  const html = renderLots([original, { ...original, eventId: 'other' }, moved]);
  expect(html).not.toContain('eventId=buy');
  expect(html).not.toContain('eventId=other');
  expect(html).toContain('eventId=sent');
  expect(html).toContain('Part of the lot history could not be verified.');
  const old = { ...moved };
  delete old.yearEnd;
  expect(renderLots([original, old])).not.toContain('lot-balances');
});

it('shows the intermediate balances and both sides of a matched transfer only when recorded', () => {
  const lot: Lot = {
    ...moved,
    eventId: 'buy',
    parentLotId: null,
    origin: 'purchase',
    yearEnd: {
      quantity: '1',
      costBasis: '10',
      reductions: [
        {
          timestamp: '2024-10-01T00:00:00Z',
          eventId: 'sale&1',
          kind: 'sale',
          quantity: '0.1',
          costBasis: '1',
          remainingQuantity: '1.9',
          remainingCostBasis: '19',
        },
        {
          timestamp: '2025-01-01T12:00:00Z',
          eventId: 'transfer',
          kind: 'transfer',
          quantity: '0.9',
          costBasis: '9',
          remainingQuantity: '1',
          remainingCostBasis: '10',
        },
      ],
    },
  };
  const html = renderLots([lot]);
  expect(html).toContain('What reduced this lot (2)');
  expect(html).toContain('1.9 BTC · Cost basis 19 USD');
  expect(html).toContain('eventId=sale%261');
  expect(html).toContain('eventId=sent');
  expect(html).toContain('eventId=received');
  expect(renderLots([lot], 'ja')).toContain('処理後の残高');
  expect(renderLots([moved])).not.toContain('What reduced this lot');
});

it('starts a sale from positive crypto balances and keeps account specific inputs separate', () => {
  const html = render([row, { ...row, asset: 'eip155:1/erc20:0xAbC', accountId: null }]);
  expect(html).toContain('href="/preview-sale?asset=BTC&amp;account=A+%26+B"');
  expect(html).toContain('href="/preview-sale?asset=eip155%3A1%2Ferc20%3A0xAbC"');
  expect(html).toContain('aria-label="Preview a sale · BTC · A &amp; B"');
  expect(
    render([
      { ...row, asset: 'fiat:JPY' },
      { ...row, asset: 'ETH', quantity: '0' },
      { ...row, asset: 'SOL', quantity: '-1' },
    ]),
  ).not.toContain('href="/preview-sale?');
});
