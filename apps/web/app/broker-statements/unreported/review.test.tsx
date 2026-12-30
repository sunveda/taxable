import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { WorksheetReport } from './calculate';
import { Review } from './review';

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
