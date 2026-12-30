import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { WorksheetReport } from './calculate';
import { Review } from './review';
import { WorksheetTrail } from './lot-history';
import { indexLotHistory } from '@svdt/tax-engine/lot-history';
import { t } from '../../../lib/i18n';

vi.mock('./actions', () => ({ reviewSales: vi.fn() }));

it('opens exact source events in separate tabs and never substitutes a lot or synthetic transfer ID', () => {
  const disposals = ['sale & /#32', 'sale & /#32', 'transfer:joined'].map((eventId, i) => ({
    id: 'lot-' + i,
    eventId,
    quantity: '1',
    asset: 'BTC',
    disposedAt: '2025-01-01T00:00:00Z',
    proceeds: '2',
    costBasis: '1',
  }));
  const report = {
    timeZone: 'UTC',
    disposals,
    transferMatches: [{ transferId: 'transfer:joined', withdrawalId: 'out/1', depositId: 'in:2' }],
    unreportedSalesWorksheet: {
      accountName: 'exchange',
      statementIds: [],
      entries: [...disposals, { id: 'missing' }].map(({ id }) => ({
        status: 'reported',
        disposalId: id,
      })),
    },
  } as unknown as WorksheetReport;
  for (const lang of ['en', 'ja'] as const) {
    const html = renderToStaticMarkup(<Review initial={report} lang={lang} />);
    const links = html.match(/<a [^>]*href="[/]transactions[?][^>]*>/g) ?? [];
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noreferrer"');
    }
    expect(links.map((link) => link.match(/eventId=([^"]+)/)?.[1])).toEqual([
      'sale+%26+%2F%2332',
      'sale+%26+%2F%2332',
      'out%2F1',
      'in%3A2',
    ]);
    expect(html).toContain(
      lang === 'en' ? 'Show all 2 lots for this transaction' : 'この取引の全2ロットを表示',
    );
  }
});

const buy = {
  id: 'buy-lot',
  ruleRefs: [],
  quantity: '1.50',
  asset: 'BTC',
  accountId: 'vault',
  eventId: 'buy & /#1',
  origin: 'purchase',
  acquiredAt: '2024-01-01T00:30:00Z',
  costBasis: '250.10',
  parentLotId: null as string | null,
};
const moved = {
  ...buy,
  id: 'move-lot',
  accountId: 'broker',
  eventId: 'pair',
  origin: 'transfer',
  parentLotId: buy.id,
  quantity: '0.75',
  costBasis: '125.05',
};
const sale = {
  id: 'sale',
  asset: 'BTC',
  accountId: 'broker',
  lotId: moved.id as string | null,
  basisShortfall: false,
};
function trail(lots: (typeof buy)[], lang: 'en' | 'ja', row = sale) {
  const transfers = new Map([
    ['pair', { transferId: 'pair', withdrawalId: 'out/2', depositId: 'in:3' }],
  ]);
  return renderToStaticMarkup(
    <WorksheetTrail
      sale={row}
      lang={lang}
      history={indexLotHistory(lots)}
      transfers={transfers}
      timeZone="America/New_York"
    />,
  );
}
it.each(['en', 'ja'] as const)(
  'follows the reviewed lot back through both sides of a transfer (%s)',
  (lang) => {
    const html = trail([moved, buy], lang);
    expect(html.indexOf('buy-lot')).toBeLessThan(html.indexOf('move-lot'));
    expect(html.match(/eventId=[^"]+/g)).toEqual([
      'eventId=buy+%26+%2F%231',
      'eventId=out%2F2',
      'eventId=in%3A3',
    ]);
    expect(html.match(/target="_blank"/g)).toHaveLength(3);
    expect(html.match(/rel="noreferrer"/g)).toHaveLength(3);
    expect(html).toContain('250.1 USD');
    expect(html).toContain('0.75 BTC');
    expect(html).toContain('2023');
    expect(html).not.toContain(t(lang).report.incompleteLotHistory);
  },
);
it('reports incomplete, mismatched, ambiguous and cyclic chains without substituting sources', () => {
  const tr = t('en').report;
  for (const rows of [
    [moved],
    [buy, moved, moved],
    [moved, { ...buy, parentLotId: moved.id }],
    [buy, { ...moved, accountId: 'other' }],
    [moved, { ...buy, asset: 'ETH' }],
  ]) {
    expect(trail(rows, 'en')).toContain(tr.incompleteLotHistory);
  }
  for (const rows of [
    [buy, moved, moved],
    [buy, { ...moved, accountId: 'other' }],
    [moved, { ...buy, asset: 'ETH' }],
  ])
    expect(trail(rows, 'en')).not.toContain('eventId=');
  expect(trail([], 'en', { ...sale, lotId: null })).toContain(tr.noIndividualLot);
  expect(trail([], 'en', { ...sale, lotId: null, basisShortfall: true })).toContain(tr.shortfall);
});
