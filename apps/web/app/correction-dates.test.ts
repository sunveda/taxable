import { formatLocalDate, localDate } from '@svdt/domain';
import { beforeEach, expect, it, vi } from 'vitest';
import { t } from '../lib/i18n';
import { addOverride } from './actions';

const { read, write, session } = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  session: { userId: 'owner', jurisdiction: 'us', timeZone: 'Pacific/Kiritimati' },
}));
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write, listEvents: read }) }));
vi.mock('../lib/session', () => ({ getSession: async () => session }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

function deposit(timestamp: string) {
  return { id: 'deposit', event: { id: 'deposit', kind: 'external_deposit', timestamp } };
}

function correction(day: string, receivedAt: string) {
  read.mockResolvedValue({ data: [deposit(receivedAt)], nextCursor: null });
  const form = new FormData();
  form.set('eventId', 'deposit');
  form.set('type', 'set_cost_basis');
  form.set('reportCurrency', session.jurisdiction === 'jp' ? 'JPY' : 'USD');
  form.set('costBasis', '100');
  form.set('acquiredAt', day);
  form.set('receivedAt', receivedAt);
  return addOverride(null, form);
}
beforeEach(() => {
  read.mockReset();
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
  expect(write.mock.calls[0]![1].action).toEqual({
    type: 'set_cost_basis',
    costBasis: '100',
    currency: 'USD',
  });
  expect(read).not.toHaveBeenCalled();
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

it.each([
  ['us', 'America/Los_Angeles', '2026-03-01T04:00:00Z', '2026-03-01'],
  ['us', 'Pacific/Kiritimati', '2025-12-31T10:05:00Z', '2026-01-02'],
  ['jp', 'UTC', '2025-12-31T14:59:59Z', '2026-01-01'],
])('rejects a day after the receipt in %s (%s) before writing', async (country, zone, at, day) => {
  session.jurisdiction = country;
  session.timeZone = zone;
  expect(await correction(day, at)).toBe('acquiredAfterReceipt');
  expect(read).toHaveBeenCalledWith('owner', { eventId: 'deposit', limit: 1 });
  expect(write).not.toHaveBeenCalled();
});

it('accepts the report day itself and caps the time at the actual early receipt', async () => {
  session.timeZone = 'America/New_York';
  const at = '2026-03-08T00:01:00-05:00';
  expect(await correction('2026-03-08', at)).toBeNull();
  expect(write.mock.calls[0]![1].action.acquiredAt).toBe('2026-03-08T05:01:00.000Z');
});

it('checks the ledger even if the submitted receipt is missing or later than the real one', async () => {
  const row = deposit('2025-02-01T00:00:00Z');
  for (const posted of ['', '2030-03-01T00:00:00Z']) {
    read.mockResolvedValueOnce({ data: [row], nextCursor: null });
    expect(await correction('2026-01-01', posted)).toBe('acquiredAfterReceipt');
  }
  expect(write).not.toHaveBeenCalled();
});

it('never dates a different, ambiguous or missing deposit', async () => {
  const at = '2025-01-02T00:00:00Z';
  const row = deposit(at);
  for (const data of [
    [],
    [row, row],
    [{ ...row, id: 'other' }],
    [{ ...row, event: { ...row.event, id: 'other' } }],
    [{ ...row, event: { ...row.event, kind: 'trade' } }],
    [deposit('2025-01-02T00:00:00')],
  ]) {
    read.mockResolvedValueOnce({ data, nextCursor: null });
    expect(await correction('2025-01-01', at)).toBe('targetUnavailable');
  }
  read.mockResolvedValueOnce({ data: [row], nextCursor: 'unexpected' });
  expect(await correction('2025-01-01', at)).toBe('targetUnavailable');
  expect(write).not.toHaveBeenCalled();
});

it('keeps the form available to retry a failed receipt lookup without saving', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  expect(await correction('2026-01-01', '2026-01-02T00:00:00Z')).toBe('receiptUnavailable');
  expect(write).not.toHaveBeenCalled();
});
