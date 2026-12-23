import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Issue } from '../../lib/api-types';
import Fixes from './page';

const { listOverrides, data } = vi.hoisted(() => ({
  listOverrides: vi.fn(),
  data: { issues: [] as Issue[], lang: 'en', readOnly: false },
}));
beforeEach(() => {
  data.issues = [];
  data.lang = 'en';
  data.readOnly = false;
  listOverrides.mockResolvedValue([]);
});
vi.mock('../../lib/backend', () => ({
  getBackend: () => ({ listOverrides, readOnly: data.readOnly }),
}));
vi.mock('../../lib/data', () => ({
  getCalculation: async () => ({
    session: { userId: 'owner', lang: data.lang, jurisdiction: 'us', taxYear: 2025 },
    calc: {
      issues: data.issues,
      transferMatches: [
        { transferId: 'match', withdrawalId: 'wallet:send', depositId: 'vault:receive' },
      ],
      reportingCurrency: 'USD',
      timeZone: 'UTC',
      overrides: [
        { overrideId: 'basis', eventId: 'deposit-a', status: 'applied' },
        { overrideId: 'price', eventId: 'match', status: 'superseded' },
        { overrideId: 'orphan', eventId: 'removed', status: 'event_not_found' },
        { overrideId: 'source-price', eventId: 'vault:receive', status: 'event_not_found' },
        {
          overrideId: 'wrong-undo',
          eventId: 'deposit-a',
          status: 'not_applicable',
          reason: 'target_not_found',
        },
      ],
    },
  }),
}));
vi.mock('../year-switcher', () => ({ YearSwitcher: () => null }));
vi.mock('../actions', () => ({ addOverride: vi.fn() }));

it.each([
  { eventId: 'deposit-b', undoVisible: true },
  { eventId: 'deposit-a', undoVisible: false },
])(
  'matches an undo from the latest history against its transaction ($eventId)',
  async ({ eventId, undoVisible }) => {
    const correction = {
      id: 'basis',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_cost_basis', costBasis: '120' },
    };
    listOverrides.mockResolvedValue([
      correction,
      {
        id: 'undo',
        eventId,
        createdAt: '2025-01-02T00:00:00Z',
        action: { type: 'revoke', overrideId: correction.id },
      },
    ]);
    const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
    expect(html.includes('name="overrideId" value="basis"')).toBe(undoVisible);
  },
);

it('links available sources and keeps missing or uncalculated targets as text', async () => {
  listOverrides.mockResolvedValue(
    [
      ['basis', 'deposit-a'],
      ['price', 'match'],
      ['orphan', 'removed'],
      ['new', 'pending'],
    ].map(([id, eventId]) => ({
      id,
      eventId,
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '120' },
    })),
  );
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  const links = Array.from(html.matchAll(/href="\/transactions\?eventId=([^"]+)"/g), ([, id]) =>
    decodeURIComponent(id!),
  );
  expect(links).toEqual(['wallet:send', 'vault:receive', 'deposit-a']);
  expect(html).toContain('<code>removed</code>');
  expect(html).toContain('<code>pending</code>');
});

it('explains a rejected undo alongside its correction history entry', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'wrong-undo',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'revoke', overrideId: 'missing' },
    },
  ]);
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Choose a correction saved for this transaction to undo.');
  expect(html).not.toContain('target_not_found');
});

it('identifies a correction on a matched deposit and links both original transactions', async () => {
  listOverrides.mockResolvedValue([
    {
      id: 'source-price',
      eventId: 'vault:receive',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '120' },
    },
  ]);
  const html = renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('vault:receive is part of a matched transfer');
  expect(html).not.toContain('Transaction not found');
  expect(html).toContain('href="/transactions?eventId=wallet%3Asend"');
  expect(html).toContain('href="/transactions?eventId=vault%3Areceive"');
});

function problem(id: string, known = true, min = '-5', suggested = false): Issue {
  return {
    id,
    message: 'Check ' + id,
    eventIds: [id],
    kind: 'example',
    asset: null,
    taxYear: 2025,
    impactKnown: known,
    impact: { min, max: '0' },
    params: {},
    ...(suggested && {
      suggestedResolution: {
        message: 'Consider this quote',
        confidence: 0.5,
        params: {},
        override: { eventId: id, action: { type: 'set_unit_price', asset: 'ETH', unitPrice: '2' } },
      },
    }),
  };
}

async function queue(params: Record<string, string | string[]>) {
  return renderToStaticMarkup(await Fixes({ searchParams: Promise.resolve(params) }));
}

it('keeps unknown, nonzero and review-only impact distinct even for negative ranges and decimal zero', async () => {
  data.issues = [
    problem('unknown', false, '0'),
    problem('negative'),
    problem('zero', true, '-0.000'),
  ];
  for (const [impact, expected] of [
    ['unknown', 'unknown'],
    ['amount', 'negative'],
    ['review', 'zero'],
  ] as const) {
    const html = await queue({ impact });
    expect(html.match(/Check \w+/g)).toEqual(['Check ' + expected]);
    expect(html).toContain('href="/fixes"');
  }
});

it('keeps calculation order and filters all suggestions before slicing, preserving only supported options in links', async () => {
  data.readOnly = true;
  data.issues = Array.from({ length: 54 }, (_, i) => problem('row' + i, true, '-2', i % 2 === 0));
  const first = await queue({ impact: 'amount', suggestion: 'yes', ignored: 'private' });
  expect(first.match(/Check row\d+/g)).toEqual(
    Array.from({ length: 25 }, (_, i) => 'Check row' + i * 2),
  );
  expect(first).toContain('href="/fixes?impact=amount&amp;suggestion=yes&amp;page=2"');
  expect(first).not.toContain('private');
  expect(first).not.toContain('name="eventId"');
  const last = await queue({ impact: 'amount', suggestion: 'yes', page: '2' });
  expect(last.match(/Check row\d+/g)).toEqual(['Check row50', 'Check row52']);
  expect(last).toContain('href="/fixes?impact=amount&amp;suggestion=yes"');
  expect(last).not.toContain('page=3');
  data.issues = data.issues.slice(0, 2);
  expect(await queue({ suggestion: 'yes', page: '2' })).toContain('Check row0');
  expect(await queue({ suggestion: 'no' })).toContain('Check row1');
});

it('preserves correction history when no issues match, with a localized way back', async () => {
  data.issues = [problem('other')];
  data.lang = 'ja';
  listOverrides.mockResolvedValue([
    {
      id: 'basis',
      eventId: 'deposit-a',
      createdAt: '2025-01-01T00:00:00Z',
      action: { type: 'set_cost_basis', costBasis: '120' },
    },
  ]);
  const html = await queue({ impact: 'unknown' });
  expect(html).toContain('条件に一致する項目はありません。');
  expect(html).toContain('条件を解除');
  expect(html).toContain('deposit-a');
});

it('falls back to the ranked list for invalid and repeated filter values', async () => {
  data.issues = [problem('a'), problem('b', false)];
  const html = await queue({ impact: ['amount', 'review'], suggestion: 'unexpected', page: '2.5' });
  expect(html.match(/Check \w+/g)).toEqual(['Check a', 'Check b']);
  expect(html).not.toContain('unexpected');
});
