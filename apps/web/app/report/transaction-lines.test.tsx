import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { Holdings } from './holdings';
import { TransactionLines, Expenses, lineAnchor, transactionTrace } from './transaction-lines';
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
  holdings: [],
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

const balance = { quantity: '0.0000000000000001', costBasis: '0.000000000000002' };
const open: Lot = { ...moved, id: 'move+/?#日本', accountId: 'A & B', yearEnd: balance };
const wallet = { accountId: open.accountId, asset: 'ETH', method: 'FIFO' as const, ...balance };
const partiallyUsed: Lot = {
  ...root,
  yearEnd: {
    quantity: '0.8',
    costBasis: '4',
    reductions: [
      {
        kind: 'transfer',
        timestamp: date,
        eventId: 'pair',
        quantity: '0.2',
        costBasis: '1',
        remainingQuantity: '0.8',
        remainingCostBasis: '4',
      },
    ],
  },
};
const held: Records = {
  ...records,
  income: [],
  disposals: [],
  expenses: [],
  lots: [open, partiallyUsed],
  holdings: [wallet, { ...wallet, accountId: root.accountId, quantity: '0.8', costBasis: '4' }],
};
const full = (eventId: string, calc = held, lang: 'ja' | 'en' = 'en') => {
  const trace = transactionTrace(calc, eventId);
  return renderToStaticMarkup(
    <>
      <TransactionLines calc={calc} trace={trace} eventId={eventId} lang={lang} />
      <Holdings calc={calc} linked={trace.balances} lang={lang} />
    </>,
  );
};
it('traces a held purchase into both wallets with exact balances, expanded targets and return links', () => {
  const html = full('buy');
  expect(html).toContain('Linked lots still open at year end (2)');
  expect(html).not.toContain('No linked disposal');
  expect(html).toContain('A &amp; B');
  expect(html).toContain('0.0000000000000001 ETH');
  expect(html).toContain('Year-end cost basis 0.000000000000002 JPY');
  expect(html.match(/class="explain lot-balances" open=""/g)).toHaveLength(2);
  expect(html).not.toContain('class="lot-reductions" open=""');
  for (const lot of held.lots) {
    const key = lineAnchor('open-lot', lot.id);
    expect(key).toMatch(/^open-lot-[a-zA-Z0-9_-]+$/);
    expect(html.split('href="#' + key + '"')).toHaveLength(2);
    expect(html.split('id="' + key + '"')).toHaveLength(2);
  }
  expect(html.match(/href="#transaction-lines"/g)).toHaveLength(2);
  expect(full('buy', held, 'ja')).toContain('年末に残った関連ロット');
});
it.each(['sent', 'received'])(
  'shows the reduced source and the new child for transfer leg %s',
  (id) => {
    const html = full(id);
    expect(html).toContain('Reduced by this transaction · wallet');
    expect(html).toContain('Acquired or moved · A &amp; B');
    expect(html.match(/class="lot-reductions" open=""/g)).toHaveLength(1);
    expect(links(render(id, held))).toEqual([
      lineAnchor('open-lot', open.id),
      lineAnchor('open-lot', root.id),
    ]);
  },
);
it('counts a lot once even if several reductions and its source refer to the same event', () => {
  const use = { ...partiallyUsed.yearEnd!.reductions![0]!, kind: 'fee' as const, eventId: 'buy' };
  const lot = { ...partiallyUsed, yearEnd: { ...balance, reductions: [use, use] } };
  const html = render('buy', { ...held, lots: [lot] });
  expect(links(html)).toEqual([lineAnchor('open-lot', lot.id)]);
  expect(html).toContain('Acquired or moved and reduced');
});
it('shows a partial sale alongside the balance, without expanding unrelated wallets', () => {
  const sold = {
    ...open,
    yearEnd: {
      ...balance,
      reductions: [
        { ...partiallyUsed.yearEnd!.reductions![0]!, eventId: 'sell', kind: 'sale' as const },
      ],
    },
  };
  const html = full('sell', {
    ...held,
    lots: [root, sold, { ...partiallyUsed, id: 'other' }],
    disposals: [{ ...sale, lotId: open.id }],
  });
  expect(links(html)).toEqual([saleKey, lineAnchor('open-lot', open.id), 'transaction-lines']);
  expect(html.match(/class="explain lot-balances" open=""/g)).toHaveLength(1);
});
it('does not link legacy, ambiguous, orphaned, foreign-asset or pooled balances', () => {
  for (const patch of [
    { lots: [open] },
    { lots: [root, open, open] },
    { lots: [root, root, open] },
    { lots: [{ ...root, asset: 'BTC' }, open] },
    { lots: [{ ...root, parentLotId: open.id }, open] },
    { lots: [root, moved] },
    { holdings: [] },
    { holdings: [wallet, wallet] },
    { holdings: [{ ...wallet, accountId: null }] },
    { holdings: [{ ...wallet, asset: 'BTC' }] },
  ]) {
    expect(links(render('buy', { ...held, ...patch }))).toEqual([]);
  }
  expect(
    links(
      render('sent', {
        ...held,
        transferMatches: [
          ...held.transferMatches,
          { transferId: 'pair', withdrawalId: 'else', depositId: 'other' },
        ],
      }),
    ),
  ).toEqual([]);
});
