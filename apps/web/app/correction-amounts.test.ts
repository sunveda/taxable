import { beforeEach, expect, it, vi } from 'vitest';
import { addOverride } from './actions';

const write = vi.hoisted(() => vi.fn());
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write }) }));
vi.mock('../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', jurisdiction: 'us', timeZone: 'UTC' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const fields = {
  set_unit_price: 'unitPrice',
  set_cost_basis: 'costBasis',
  classify_withdrawal: 'proceeds',
} as const;
type Type = keyof typeof fields;

function submit(type: Type, value?: string) {
  const form = new FormData();
  form.set('eventId', 'sale');
  form.set('type', type);
  if (type === 'set_unit_price') form.set('asset', 'ETH');
  if (type === 'classify_withdrawal') form.set('as', 'spent');
  if (value !== undefined) form.set(fields[type], value);
  return addOverride(null, form);
}

beforeEach(() => write.mockReset());

it.each(Object.keys(fields) as Type[])(
  'rejects malformed %s amounts before writing an override',
  async (type) => {
    for (const value of [
      '1,23',
      '1 2',
      '1$2',
      '¥1,234$',
      '1,234 567',
      '1.2,34',
      '1e3',
      '-1',
      '$',
    ]) {
      expect(await submit(type, value), value).toBe('invalidAmount');
    }
    expect(write).not.toHaveBeenCalled();
  },
);

it.each([
  ['set_unit_price', '$ 1,234.000000000000000001', '1234.000000000000000001'],
  ['set_cost_basis', '1\u202f234\u202f567.00 ¥', '1234567.00'],
  ['classify_withdrawal', ' 0.00 ', '0.00'],
] as const)('preserves the exact %s decimal', async (type, input, amount) => {
  expect(await submit(type, input)).toBeNull();
  expect(write).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({ action: expect.objectContaining({ type, [fields[type]]: amount }) }),
  );
});

it('keeps empty optional proceeds distinct from invalid input and an explicit zero', async () => {
  for (const blank of [undefined, '  ']) {
    expect(await submit('classify_withdrawal', blank)).toBeNull();
    expect(write.mock.lastCall?.[1].action).toEqual({ type: 'classify_withdrawal', as: 'spent' });
  }
});
