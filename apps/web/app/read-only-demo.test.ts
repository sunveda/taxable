import { expect, it, vi } from 'vitest';
import { addOverride, importFile } from './actions';

vi.mock('../lib/backend', () => ({ getBackend: () => ({ readOnly: true }) }));
vi.mock('../lib/session', () => ({ getSession: async () => ({ userId: 'demo' }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

it('rejects direct server actions before reading file, account or correction fields', async () => {
  const form = new FormData();
  const read = vi.spyOn(form, 'get');
  await expect(importFile({ status: 'idle' }, form)).resolves.toEqual({
    status: 'error',
    error: 'readOnly',
    account: '',
    importerId: '',
  });
  await expect(addOverride(null, form)).resolves.toBe('readOnly');
  expect(read).not.toHaveBeenCalled();
});
