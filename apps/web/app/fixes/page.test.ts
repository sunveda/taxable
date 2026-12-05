import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import Fixes from './page';

const { listOverrides } = vi.hoisted(() => ({ listOverrides: vi.fn() }));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ listOverrides }) }));
vi.mock('../../lib/data', () => ({
  getCalculation: async () => ({
    session: { userId: 'owner', lang: 'en', jurisdiction: 'us', taxYear: 2025 },
    calc: {
      issues: [],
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
    const html = renderToStaticMarkup(await Fixes());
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
  const html = renderToStaticMarkup(await Fixes());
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
  const html = renderToStaticMarkup(await Fixes());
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
  const html = renderToStaticMarkup(await Fixes());
  expect(html).toContain('vault:receive is part of a matched transfer');
  expect(html).not.toContain('Transaction not found');
  expect(html).toContain('href="/transactions?eventId=wallet%3Asend"');
  expect(html).toContain('href="/transactions?eventId=vault%3Areceive"');
});
