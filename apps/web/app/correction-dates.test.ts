import { formatLocalDate, localDate } from '@svdt/domain';
import { beforeEach, expect, it, vi } from 'vitest';
import { t } from '../lib/i18n';
import { addOverride } from './actions';

const { write, session } = vi.hoisted(() => ({
  write: vi.fn(),
  session: { userId: 'owner', jurisdiction: 'us', timeZone: 'Pacific/Kiritimati' },
}));
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write }) }));
vi.mock('../lib/session', () => ({ getSession: async () => session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

function correction(day: string, receivedAt: string) {
  const form = new FormData();
  form.set('eventId', 'deposit');
  form.set('type', 'set_cost_basis');
  form.set('costBasis', '100');
  form.set('acquiredAt', day);
  form.set('receivedAt', receivedAt);
  return addOverride(null, form);
}
beforeEach(() => {
  write.mockReset();
  session.jurisdiction = 'us';
  session.timeZone = 'Pacific/Kiritimati';
});

it.each([
  ['2025-01-01', '2025-01-03T00:00:00Z'],
  ['2025-01-01', '2024-12-31T10:30:00Z'],
])('records the selected acquisition day %s for a receipt at %s', async (day, receivedAt) => {
  expect(await correction(day, receivedAt)).toBeNull();
  const action = write.mock.calls[0]![1].action;
  expect(formatLocalDate(localDate(action.acquiredAt, session.timeZone))).toBe(day);
  expect(Date.parse(action.acquiredAt)).toBeLessThanOrEqual(Date.parse(receivedAt));
  for (const lang of ['ja', 'en'] as const) {
    expect(t(lang).fixes.action(action, 'USD', session.timeZone)).toContain(day);
  }
});

it.each(['2025-02-29', 'not-a-date'])('rejects the invalid acquisition day %s', async (day) => {
  expect(await correction(day, '2025-03-20T12:00:00Z')).toBe('invalidCorrection');
  expect(write).not.toHaveBeenCalled();
});

it('allows an omitted day without inventing an acquisition date', async () => {
  expect(await correction('', '2025-03-20T12:00:00Z')).toBeNull();
  expect(write.mock.calls[0]![1].action).toEqual({ type: 'set_cost_basis', costBasis: '100' });
});

it('rejects a calendar day skipped in the selected time zone', async () => {
  session.timeZone = 'Pacific/Apia';
  expect(await correction('2011-12-30', '2012-01-05T12:00:00Z')).toBe('invalidCorrection');
  expect(write).not.toHaveBeenCalled();
});

it('keeps Japanese midnight for a leap-day acquisition under the Japan rule pack', async () => {
  session.jurisdiction = 'jp';
  expect(await correction('2024-02-29', '2025-03-20T12:00:00Z')).toBeNull();
  expect(write.mock.calls[0]![1].action.acquiredAt).toBe('2024-02-29T00:00:00+09:00');
});
