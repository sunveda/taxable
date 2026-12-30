import { describe, expect, it, vi } from 'vitest';
import { reviewSales } from './actions';
import { calculateWorksheet } from './calculate';

vi.mock('../../../lib/session', () => ({
  getSession: async () => ({ userId: 'signed-in', lang: 'en' }),
}));
vi.mock('./calculate', () => ({ calculateWorksheet: vi.fn() }));

describe('account sale review form', () => {
  it('reassesses corrected statements without applying an earlier confirmation', async () => {
    const form = new FormData();
    form.set('operation', 'corrections');
    form.set('replacement:old', 'final');
    form.set('replacement:final', '');
    form.set('confirm', 'prior-key');
    form.set('sale:prior-key', 'previous-transaction');
    await reviewSales('wallet', form);
    expect(calculateWorksheet).toHaveBeenLastCalledWith(
      { userId: 'signed-in', lang: 'en' },
      {
        accountName: 'wallet',
        replacements: [{ previousId: 'old', currentId: 'final' }],
        confirmed: [],
      },
    );
  });

  it('submits only explicitly checked keys and their own transaction references', async () => {
    const form = new FormData();
    form.set('operation', 'confirm');
    form.set('replacement:old', 'final');
    form.append('confirm', 'first');
    form.append('confirm', 'second');
    form.set('sale:first', '  ref1  ');
    form.set('sale:unchecked', 'ref3');
    await reviewSales('wallet', form);
    expect(calculateWorksheet).toHaveBeenLastCalledWith(
      { userId: 'signed-in', lang: 'en' },
      {
        accountName: 'wallet',
        replacements: [{ previousId: 'old', currentId: 'final' }],
        confirmed: [{ reviewKey: 'first', saleTransactionId: 'ref1' }, { reviewKey: 'second' }],
      },
    );
  });

  it('requires a selection before issuing a confirmation request', async () => {
    vi.mocked(calculateWorksheet).mockClear();
    const form = new FormData();
    form.set('operation', 'confirm');
    expect(await reviewSales('wallet', form)).toEqual({
      error: 'Select at least one sale to confirm.',
    });
    expect(calculateWorksheet).not.toHaveBeenCalled();
  });
});
