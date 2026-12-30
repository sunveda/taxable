import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ComponentProps } from 'react';
import { MatchedTransfers, transferWindow } from './matched-transfers';
import { lineAnchor, TransactionLines, transactionTrace } from './transaction-lines';
import { t } from '../../lib/i18n';

type Records = ComponentProps<typeof TransactionLines>['calc'];
const matches = Array.from({ length: 51 }, (_, i) => ({
  withdrawalId: 'out/' + i + ' +日本?#&',
  depositId: 'in/' + i,
  transferId: 'pair/' + i + ' #振替?',
}));
const pair = matches[25]!;
const calc: Records = {
  disposals: [],
  income: [],
  expenses: [],
  lots: [],
  holdings: [],
  transferMatches: matches,
  reportingCurrency: 'USD',
  taxYear: 2025,
  timeZone: 'UTC',
  rulePack: { id: 'us', version: 'test', status: 'draft' },
};
const anchor = lineAnchor('transfer', pair.transferId);

function render(eventId: string, page?: string | string[], data = calc) {
  const trace = transactionTrace(data, eventId);
  const view = transferWindow(data.transferMatches, page, trace);
  const header = renderToStaticMarkup(
    <TransactionLines
      calc={data}
      lang="ja"
      eventId={eventId}
      trace={trace}
      transferHref={view.transferHref}
    />,
  );
  const table = renderToStaticMarkup(<MatchedTransfers lang="ja" view={view} />);
  return { header, table, view };
}

it.each([pair.withdrawalId, pair.depositId])(
  'opens the unique evidence row on page two for %s',
  (id) => {
    const { header, table, view } = render(id);
    expect(view.page).toBe(2);
    expect(view.rows).toEqual(matches.slice(25, 50));
    expect(table).toContain('<details open=""');
    expect(header).toContain('href="#' + anchor + '"');
    expect(header).toContain('この振替の詳細を見る');
    expect(table.match(/id="transfer-[^"]+"/g)).toEqual(['id="' + anchor + '"']);
    expect(table).toContain('tabindex="-1"');
    expect(table).toContain('href="#transaction-lines"');
    expect(table).toContain(t('ja').report.missingMatchEvidence);
    expect(view.pageHref(3)).toBe(
      '/report?transferPage=3&' + new URLSearchParams({ eventId: id }) + '#matched-transfers',
    );
  },
);

it('keeps the exact event on manual pages and links back to the same pair from both locations', () => {
  for (const page of ['1', '3', '999']) {
    const { header, table, view } = render(pair.withdrawalId, page);
    expect(view.page).toBe(page === '1' ? 1 : 3);
    expect(table).not.toContain('id="transfer-');
    expect(table).not.toContain('href="#transaction-lines"');
    const url = new URL(view.transferHref!, 'https://example.test');
    expect([...url.searchParams]).toEqual([
      ['transferPage', '2'],
      ['eventId', pair.withdrawalId],
    ]);
    expect(url.hash).toBe('#' + anchor);
    for (const html of [header, table])
      expect(html).toContain(view.transferHref!.replace('&', '&amp;'));
    expect(
      render(url.searchParams.get('eventId')!, url.searchParams.get('transferPage')!).table,
    ).toContain('id="' + anchor + '"');
  }
});

it('opens the right boundary pages and falls back to the selection on malformed pages', () => {
  expect(render(matches[24]!.depositId).view.page).toBe(1);
  expect(render(matches[50]!.depositId).view.page).toBe(3);
  for (const page of ['-7', '0', '1.5', ['1', '2']])
    expect(render(pair.depositId, page).view.page).toBe(2);
});

it('leaves ordinary reports closed and preserves unrelated transaction selections while browsing', () => {
  const defaultView = transferWindow(matches, undefined);
  expect(defaultView.open).toBe(false);
  expect(defaultView.pageHref(2)).toBe('/report?transferPage=2#matched-transfers');
  const { header, table, view } = render('other');
  expect(view.open).toBe(false);
  expect(header).not.toContain('この振替の詳細を見る');
  expect(table).not.toContain('id="transfer-');
  expect(view.pageHref(2)).toContain('eventId=other#matched-transfers');
});

it('never guesses which row to highlight when either leg or the transfer ID is reused', () => {
  const another = matches[0]!;
  for (const transferMatches of [
    [pair, { ...another, transferId: pair.transferId }],
    [pair, { ...another, withdrawalId: pair.depositId }],
    [pair, { ...another, depositId: pair.withdrawalId }],
    [pair, { ...another, depositId: pair.depositId }],
    [{ ...pair, depositId: pair.withdrawalId }],
  ]) {
    const { header, view, table } = render(pair.withdrawalId, undefined, {
      ...calc,
      transferMatches,
    });
    expect(view.transferHref).toBeUndefined();
    expect(header).not.toContain('この振替の詳細を見る');
    expect(table).not.toContain('id="transfer-');
  }
});

it('keeps the outside-year evidence label for uniquely linked older transfers', () => {
  const data = { ...calc, transferMatches: [{ ...pair, evidence: null }] };
  const { table } = render(pair.depositId, undefined, data);
  expect(table).toContain(t('ja').report.outsideMatchYear);
  expect(table).not.toContain(t('ja').report.missingMatchEvidence);
  expect(table).toContain('id="' + anchor + '"');
});
