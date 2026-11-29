import { beforeEach, describe, expect, it, vi } from 'vitest';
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
