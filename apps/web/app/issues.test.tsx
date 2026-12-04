import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Issue } from '../lib/api-types';
import { IssueList } from './issues';

vi.mock('./actions', () => ({ addOverride: vi.fn() }));

const instant = '2026-01-01T07:30:45.123Z';
function render(lang: 'en' | 'ja', zone: string, quotedAt?: string) {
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
      confidence: 0.4,
      params: quotedAt === undefined ? {} : { quotedAt },
      message: 'Suggested price from an earlier calculation.',
    },
  };
  return renderToStaticMarkup(
    <IssueList issues={[issue]} transferMatches={[]} currency="USD" lang={lang} timeZone={zone} />,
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
