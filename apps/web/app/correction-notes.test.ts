import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api-types';
import { addOverride } from './actions';

const write = vi.hoisted(() => vi.fn());
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write }) }));
vi.mock('../lib/session', () => ({
  getSession: async () => ({ userId: 'user', jurisdiction: 'jp' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

function correction(note?: string | Blob) {
  const form = new FormData();
  form.set('eventId', 'original');
  form.set('type', 'classify_withdrawal');
  form.set('as', 'own_wallet');
  if (note !== undefined) form.set('note', note);
  return form;
}

describe('web correction notes', () => {
  beforeEach(() => write.mockReset());

  it('preserves multiline notes at the API length limit after normalizing form newlines', async () => {
    const prefix = '本'.repeat(1998);
    await addOverride(null, correction(prefix + '\r\n1'));
    expect(write).toHaveBeenCalledWith('user', {
      eventId: 'original',
      action: { type: 'classify_withdrawal', as: 'own_wallet' },
      note: prefix + '\n1',
    });
  });

  it('stores an undo explanation on the new revocation', async () => {
    const form = correction('  Receipt found  ');
    form.set('type', 'revoke');
    form.set('overrideId', 'previous');
    await addOverride(null, form);
    expect(write).toHaveBeenCalledWith('user', {
      eventId: 'original',
      action: { type: 'revoke', overrideId: 'previous' },
      note: 'Receipt found',
    });
  });

  it.each([undefined, ' \r\n '])('keeps an unannotated correction valid', async (note) => {
    await addOverride(null, correction(note));
    expect(write).toHaveBeenCalledWith('user', {
      eventId: 'original',
      action: { type: 'classify_withdrawal', as: 'own_wallet' },
    });
  });

  it.each(['x'.repeat(2001), new Blob(['not text'])])(
    'rejects an invalid note atomically',
    async (note) => {
      expect(await addOverride(null, correction(note))).toBe('invalidNote');
      expect(write).not.toHaveBeenCalled();
    },
  );
});

describe('correction submission after a ledger change', () => {
  it('returns a recoverable form error when the target no longer exists', async () => {
    write.mockRejectedValueOnce(new ApiError(422, 'unknown_event', 'No such event'));
    expect(await addOverride(null, correction('Keep this explanation'))).toBe('targetUnavailable');
  });

  it.each([
    new ApiError(422, 'invalid_request', 'Invalid correction'),
    new ApiError(503, 'unavailable', 'API unavailable'),
  ])('preserves other backend failures', async (error) => {
    write.mockRejectedValueOnce(error);
    await expect(addOverride(null, correction())).rejects.toBe(error);
  });
});

it('requires explicit confirmation of one exact deposit and reports a stale source', async () => {
  write.mockReset();
  const action = {
    type: 'mark_spam',
    accountId: 'wallet',
    asset: 'XYZ',
    quantity: '1',
    receivedAt: '2025-01-01T00:00:00Z',
  };
  const form = new FormData();
  form.set('eventId', 'original');
  for (const [key, value] of Object.entries(action)) form.set(key, value);
  expect(await addOverride(null, form)).toBe('invalidCorrection');
  form.set('confirmed', 'spam');
  form.append('quantity', '2');
  expect(await addOverride(null, form)).toBe('invalidCorrection');
  expect(write).not.toHaveBeenCalled();
  form.set('quantity', '1');
  write.mockRejectedValueOnce(new ApiError(422, 'spam_conflict', 'refresh'));
  expect(await addOverride(null, form)).toBe('spamConflict');
  expect(write).toHaveBeenCalledWith('user', { eventId: 'original', action });
});
