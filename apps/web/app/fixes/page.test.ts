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
      transferMatches: [],
      reportingCurrency: 'USD',
      timeZone: 'UTC',
      overrides: [{ overrideId: 'basis', eventId: 'deposit-a', status: 'applied' }],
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
