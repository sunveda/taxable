import { beforeEach, expect, it, vi } from 'vitest';
import { addOverride } from './actions';

const { write, session } = vi.hoisted(() => ({
  write: vi.fn(),
  session: { userId: 'owner', jurisdiction: 'us', timeZone: 'UTC' },
}));
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write }) }));
vi.mock('../lib/session', () => ({
  getSession: async () => session,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const fields = {
  set_unit_price: 'unitPrice',
  set_cost_basis: 'costBasis',
  classify_withdrawal: 'proceeds',
} as const;
type Type = keyof typeof fields;

function submit(type: Type, value?: string, shown: string | null = 'USD', suggestion?: string) {
  const form = new FormData();
  form.set('eventId', 'sale');
  if (shown !== null) form.set('reportCurrency', shown);
  if (suggestion) form.set('currency', suggestion);
  form.set('type', type);
  if (type === 'set_unit_price') form.set('asset', 'ETH');
  if (type === 'classify_withdrawal') form.set('as', 'spent');
  if (value !== undefined) form.set(fields[type], value);
  return addOverride(null, form);
}

beforeEach(() => {
  write.mockReset();
  session.jurisdiction = 'us';
});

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
  const currency = type === 'set_cost_basis' ? 'JPY' : 'USD';
  if (currency === 'JPY') session.jurisdiction = 'jp';
  expect(await submit(type, input, currency)).toBeNull();
  expect(write).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({
      action: expect.objectContaining({ type, [fields[type]]: amount, currency }),
    }),
  );
});

it('keeps empty optional proceeds distinct from invalid input and an explicit zero', async () => {
  for (const blank of [undefined, '  ']) {
    expect(await submit('classify_withdrawal', blank)).toBeNull();
    expect(write.mock.lastCall?.[1].action).toEqual({ type: 'classify_withdrawal', as: 'spent' });
  }
});

it.each(Object.keys(fields) as Type[])(
  'rejects stale or conflicting currency on %s',
  async (type) => {
    for (const value of ['¥10', '10 ￥']) expect(await submit(type, value)).toBe('wrongCurrency');
    for (const shown of [null, 'JPY', 'EUR'])
      expect(await submit(type, '10', shown)).toBe('currencyChanged');
    expect(await submit(type, '10', 'USD', 'JPY')).toBe('currencyChanged');
    session.jurisdiction = 'jp';
    expect(await submit(type, '$0', 'JPY')).toBe('wrongCurrency');
    expect(await submit(type, '0', 'USD')).toBe('currencyChanged');
    expect(write).not.toHaveBeenCalled();
  },
);

it('keeps the original currency on all monetary history labels across report changes', async () => {
  const { t, correctionReason } = await import('../lib/i18n');
  for (const lang of ['en', 'ja'] as const) {
    const fixes = t(lang).fixes;
    for (const action of [
      { type: 'set_unit_price', asset: 'ETH', unitPrice: '125', currency: 'JPY' },
      { type: 'set_cost_basis', costBasis: '125', currency: 'JPY' },
      { type: 'classify_withdrawal', as: 'spent', proceeds: '125', currency: 'JPY' },
    ] as const) {
      const label = fixes.action(action, 'USD', 'UTC');
      expect(label).toContain('125 JPY');
      expect(label).not.toContain('USD');
    }
    expect(correctionReason(lang, 'currency_mismatch')).toContain(
      lang === 'en' ? 'without conversion' : '換算せずに',
    );
  }
});

it('flags only monetary corrections missing their original currency, including zero proceeds', async () => {
  const { t } = await import('../lib/i18n');
  for (const lang of ['en', 'ja'] as const) {
    const fixes = t(lang).fixes;
    const warning = lang === 'en' ? 'original currency not recorded' : '元の通貨は未記録';
    for (const action of [
      { type: 'set_unit_price', asset: 'BTC', unitPrice: '0' },
      { type: 'set_cost_basis', costBasis: '0' },
      { type: 'classify_withdrawal', as: 'spent', proceeds: '0' },
    ] as const) {
      const label = fixes.action(action, 'JPY', 'UTC');
      expect(label).toContain('0 JPY');
      expect(label).toContain(warning);
      expect(fixes.action({ ...action, currency: 'JPY' }, 'JPY', 'UTC')).not.toContain(warning);
    }
    for (const action of [
      { type: 'classify_withdrawal', as: 'own_wallet' },
      { type: 'classify_withdrawal', as: 'spent' },
      { type: 'revoke', overrideId: 'prior' },
    ] as const)
      expect(fixes.action(action, 'USD', 'UTC')).not.toContain(warning);
  }
});
