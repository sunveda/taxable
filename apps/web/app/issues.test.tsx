import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { PriceQuote } from '@svdt/domain';
import type { Issue } from '../lib/api-types';
import { IssueList } from './issues';

vi.mock('./actions', () => ({ addOverride: vi.fn() }));

const instant = '2026-01-01T07:30:45.123Z';
function render(
  lang: 'en' | 'ja',
  zone: string,
  quotedAt?: string,
  referenceQuote?: PriceQuote,
  readOnly = false,
) {
  const issue: Issue = {
    id: 'missing-price',
    kind: 'missing_price',
    asset: 'BTC',
    eventIds: ['deposit'],
    taxYear: 2026,
    message: 'Price missing.',
    impact: { min: '0', max: '50' },
    impactKnown: true,
    params: {},
    suggestedResolution: {
      override: {
        eventId: 'deposit',
        action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '50' },
      },
      ...(referenceQuote && { referenceQuote }),
      confidence: 0.4,
      params: quotedAt === undefined ? {} : { quotedAt },
      message: 'Suggested price from an earlier calculation.',
    },
  };
  return renderToStaticMarkup(
    <IssueList
      readOnly={readOnly}
      issues={[issue]}
      transferMatches={[]}
      currency="USD"
      lang={lang}
      timeZone={zone}
    />,
  );
}

it.each([
  ['en', 'America/Los_Angeles', 'Dec 31, 2025', '11:30:45'],
  ['ja', 'Asia/Tokyo', '2026/01/01', '16:30:45'],
] as const)('shows the price quote in the report time zone in %s', (lang, zone, day, time) => {
  const html = render(lang, zone, instant);
  expect(html).toContain('dateTime="' + instant + '"');
  expect(html).toContain(day);
  expect(html).toContain(time);
});

it.each([undefined, 'invalid'])(
  'keeps an older suggestion usable with timestamp %s',
  (quotedAt) => {
    const html = render('en', 'America/New_York', quotedAt);
    expect(html).not.toContain('<time');
    expect(html).toContain('Suggested price from an earlier calculation.');
  },
);

it.each([
  ['en', 'BTC', 'Price source', '1 BTC = 50.000 USD'],
  ['ja', 'fiat:EUR', '換算に使った為替レートの出典', '1 EUR = 1.25 USD'],
] as const)('shows the original reference quote for %s and %s', (lang, asset, label, rate) => {
  const html = render(lang, 'UTC', undefined, {
    source: 'Synthetic desk',
    timestamp: instant,
    currency: 'USD',
    asset,
    unitPrice: asset === 'BTC' ? '50.000' : '1.25',
  });
  expect(html).toContain(label);
  expect(html).toContain('Synthetic desk');
  expect(html).toContain(rate);
  expect(html).toContain('dateTime="' + instant + '"');
  expect(html).toContain('name="unitPrice" value="50"');
  expect(html.match(/name="reportCurrency" value="USD"/g)).toHaveLength(2);
});

it.each([
  ['en', 'The acquisition date and time must be at or before receipt.'],
  ['ja', '取得日時は資産を受け取った日時以前に設定してください。'],
] as const)('explains rejected acquisition dates in %s', (lang, expected) => {
  const issue: Issue = {
    id: 'invalid',
    kind: 'invalid_override',
    eventIds: ['deposit'],
    asset: null,
    taxYear: 2025,
    message: 'Correction failed (acquired_after_receipt).',
    params: { eventId: 'deposit', overrideId: 'basis', reason: 'acquired_after_receipt' },
    impact: { min: '0', max: '0' },
    impactKnown: true,
  };
  const html = renderToStaticMarkup(
    <IssueList issues={[issue]} transferMatches={[]} currency="USD" timeZone="UTC" lang={lang} />,
  );
  expect(html).toContain(expected);
  expect(html).not.toContain('acquired_after_receipt');
});

it('links a matched withdrawal to its sources and keeps an absent correction target as text', () => {
  const orphan = (eventId: string): Issue => ({
    id: 'orphan-' + eventId,
    kind: 'orphaned_override',
    eventIds: [eventId],
    asset: null,
    taxYear: 2025,
    message: 'The transaction is missing.',
    params: { eventId },
    impact: { min: '0', max: '0' },
    impactKnown: false,
  });
  const html = renderToStaticMarkup(
    <IssueList
      issues={[orphan('send'), orphan('missing')]}
      transferMatches={[
        { transferId: 'pair', withdrawalId: 'send', depositId: 'receive', evidence: null },
      ]}
      currency="USD"
      timeZone="UTC"
      lang="en"
    />,
  );
  expect(html).toContain('send is part of a matched transfer');
  expect(html).toContain('href="/transactions?eventId=send"');
  expect(html).toContain('href="/transactions?eventId=receive"');
  expect(html).toContain('<code>missing</code>');
  expect(html).not.toContain('href="/transactions?eventId=missing"');
});

it.each(['en', 'ja'] as const)(
  'retains quote evidence without correction controls in the hosted %s demo',
  (lang) => {
    const quote = {
      source: 'Synthetic desk',
      timestamp: instant,
      currency: 'USD',
      asset: 'BTC',
      unitPrice: '50.000',
    };
    const html = render(lang, 'UTC', instant, quote, true);
    expect(html).toContain('Synthetic desk');
    expect(html).toContain('dateTime="' + instant + '"');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('name="eventId"');
    expect(render(lang, 'UTC', instant, quote)).toContain('name="eventId"');
  },
);

it('opens the affected asset and wallet even when fixes are read-only', () => {
  const issue: Issue = {
    id: 'balance',
    kind: 'negative_balance',
    asset: 'BTC',
    eventIds: ['sale'],
    taxYear: 2025,
    message: 'Balance below zero',
    params: { accountId: 'A & B', shortfall: '1' },
    impact: { min: '0', max: '0' },
    impactKnown: false,
  };
  const html = renderToStaticMarkup(
    <IssueList
      readOnly
      issues={[issue]}
      transferMatches={[]}
      currency="USD"
      timeZone="UTC"
      lang="en"
    />,
  );
  expect(html).toContain('href="/transactions?asset=BTC&amp;wallet=A+%26+B"');
  expect(html).toContain('Review BTC transactions in A &amp; B');
  expect(html).not.toContain('href="/import"');
});

it.each([
  ['en', 'America/Los_Angeles', '2025-12-31', 'Acquired on (required)', 'Acquired on (optional)'],
  ['ja', 'Asia/Tokyo', '2026-01-01', '取得日（必須）', '取得日（任意）'],
] as const)(
  'limits both cost basis forms to the receipt day in %s',
  (lang, zone, day, required, optional) => {
    function form(kind: 'missing_basis' | 'missing_acquisition_date', receivedAt = instant) {
      const issue: Issue = {
        id: 'deposit',
        kind,
        eventIds: ['deposit'],
        asset: 'BTC',
        taxYear: 2026,
        message: 'Check deposit',
        params: { asset: 'BTC', quantity: '1', receivedAt, costBasis: '0.0100' },
        impact: { min: '0', max: '0' },
        impactKnown: false,
      };
      return renderToStaticMarkup(
        <IssueList
          issues={[issue]}
          transferMatches={[]}
          currency="USD"
          timeZone={zone}
          lang={lang}
        />,
      );
    }
    for (const kind of ['missing_basis', 'missing_acquisition_date'] as const) {
      const html = form(kind);
      const date = html.match(/<input[^>]*name="acquiredAt"[^>]*>/)?.[0];
      expect(date).toContain('max="' + day + '"');
      expect(html).toContain(kind === 'missing_basis' ? optional : required);
      expect(html).toContain(zone);
      expect(date?.includes('required')).toBe(kind === 'missing_acquisition_date');
      expect(html.includes('value="0.0100"')).toBe(kind === 'missing_acquisition_date');
      expect(form(kind, 'invalid')).not.toContain('max="');
    }
  },
);
