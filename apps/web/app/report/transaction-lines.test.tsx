import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { TransactionLines, Expenses, lineAnchor } from './transaction-lines';
import type { Lot, Disposal } from '../../lib/api-types';
type Records = ComponentProps<typeof TransactionLines>['calc'];
const date = '2025-03-15T12:00:00Z';
const base = { accountId: 'wallet', asset: 'ETH', quantity: '1', ruleRefs: [] };
const root: Lot = {
  ...base,
  id: 'root',
  parentLotId: null,
  acquiredAt: date,
  origin: 'purchase',
  costBasis: '5',
  eventId: 'buy',
};
const moved: Lot = {
  ...root,
  id: 'move',
  parentLotId: 'root',
  eventId: 'pair',
  origin: 'transfer',
};
const sale: Disposal = {
  ...base,
  id: 'sale+/?#日本',
  eventId: 'sell',
  quantity: '1',
  costBasis: '5',
  proceeds: '9',
  sellingCosts: '1',
  gain: '3',
  lotId: 'move',
  acquiredAt: date,
  disposedAt: date,
  basisShortfall: false,
  kind: 'sale',
  term: null,
};
const records: Records = {
  lots: [moved, root],
  disposals: [sale, { ...sale, id: 'fee', eventId: 'pair', lotId: null }],
  income: [
    {
      ...base,
      id: 'earned',
      eventId: 'buy',
      receivedAt: date,
      taxable: true,
      incomeType: 'staking',
      value: '5',
    },
  ],
  expenses: [
    { ...base, id: 'paid', eventId: 'pair', paidAt: date, value: '4', ruleRefs: ['fixture.rule'] },
  ],
  rulePack: { id: 'jp', version: 'legacy', status: 'draft' },
  reportingCurrency: 'JPY',
  timeZone: 'Asia/Tokyo',
  taxYear: 2025,
  transferMatches: [{ withdrawalId: 'sent', depositId: 'received', transferId: 'pair' }],
};
const render = (eventId: string, patch: Partial<Records> = {}, lang: 'ja' | 'en' = 'en') =>
  renderToStaticMarkup(
    <TransactionLines eventId={eventId} calc={{ ...records, ...patch }} lang={lang} />,
  );
const links = (html: string) => Array.from(html.matchAll(/href="#([^"]+)"/g), (m) => m[1]);
const saleKey = lineAnchor('disposal', sale.id);
it('traces the original acquisition through a transfer without claiming a sale or inferring similar IDs', () => {
  const html = render('buy');
  expect(links(html)).toEqual([saleKey, lineAnchor('income', 'earned')]);
  expect(html).toContain('Lot used in a disposal');
  expect(html).not.toContain('sale+/?#');
  expect(render('buy+ &')).toContain('eventId=buy%2B+%26');
  expect(render('bu')).toContain('No linked disposal');
  expect(render('BUY', {}, 'ja')).toContain('明細はありません');
});
it.each(['sent', 'received'])(
  'links both legs, the fee, the separate expense and the disposed lot for %s',
  (id) => {
    const html = render(id);
    expect(links(html)).toEqual([
      saleKey,
      lineAnchor('disposal', 'fee'),
      lineAnchor('expense', 'paid'),
    ]);
    expect(html).toContain('eventId=received');
    expect(html).toContain('eventId=sent');
    expect(links(render(id, { transferMatches: [] }))).toEqual([]);
    expect(
      links(
        render(id, { transferMatches: [...records.transferMatches, ...records.transferMatches] }),
      ),
    ).toEqual([]);
  },
);
it('shows one line per disposal in report order, even when a lot and its sale reference the same source', () => {
  const repeated = { ...sale, id: 'another', lotId: null };
  const html = render('sell', {
    lots: [{ ...root, eventId: 'sell' }, moved],
    disposals: [sale, repeated],
  });
  expect(links(html)).toEqual([saleKey, lineAnchor('disposal', 'another')]);
  expect(html).not.toContain('Lot used in a disposal');
});
it('does not cross a cycle, duplicate lot, missing parent or asset mismatch', () => {
  for (const lots of [
    [root, moved, root],
    [{ ...root, parentLotId: 'move' }, moved],
    [moved],
    [root, { ...moved, asset: 'BTC' }],
  ]) {
    expect(links(render('buy', { lots, income: [] }))).toEqual([]);
    expect(links(render('sell', { lots }))).toEqual([saleKey]);
  }
});
it('connects a separate fee to its exact source pair and recorded rule without assuming the current pack', () => {
  const html = renderToStaticMarkup(<Expenses calc={records} lang="en" />);
  expect(html).toContain('id="' + lineAnchor('expense', 'paid') + '"');
  expect(html).toContain('eventId=sent');
  expect(html).toContain('eventId=received');
  expect(html).toContain('fixture.rule');
  expect(renderToStaticMarkup(<Expenses calc={{ ...records, expenses: [] }} lang="ja" />)).toBe('');
});

it('shows provisional zero expense evidence only when recorded', () => {
  const fee = records.expenses[0]!;
  const missing = {
    ...records,
    expenses: [{ ...fee, value: '0', valueSource: { kind: 'missing_price' as const } }],
  };
  expect(renderToStaticMarkup(<Expenses calc={missing} lang="en" />)).toContain('No usable price');
  expect(renderToStaticMarkup(<Expenses calc={missing} lang="ja" />)).toContain('暫定的に0');
  expect(renderToStaticMarkup(<Expenses calc={records} lang="en" />)).not.toContain(
    'Valuation source',
  );
});
