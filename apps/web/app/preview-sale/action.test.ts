import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../../lib/session';
import { saleSettings } from './settings';
import { estimateSale } from './action';

const { readSession, previewSale } = vi.hoisted(() => ({
  readSession: vi.fn(),
  previewSale: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../lib/session', () => ({ getSession: readSession }));
vi.mock('../../lib/backend', () => ({ getBackend: () => ({ mode: 'api', previewSale }) }));
const workspace: Session = {
  userId: 'owner',
  jurisdiction: 'us',
  timeZone: 'America/New_York',
  taxYear: 2025,
  method: 'FIFO',
  lang: 'en',
  openingIds: { USD: 'a'.repeat(64), JPY: null },
  priceId: 'b'.repeat(64),
};
function proposedSale() {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    account: 'Wallet',
    asset: 'BTC',
    quantity: '1.00000001',
    proceeds: '310.05',
    at: '2025-12-31T23:59',
    settings: saleSettings(workspace, 'api').revision,
  }))
    form.set(name, value);
  return form;
}
beforeEach(() => {
  vi.clearAllMocks();
  readSession.mockResolvedValue(workspace);
});
it('uses the server workspace and passes exact decimals, UTC time and selected snapshots', async () => {
  const form = proposedSale();
  await estimateSale(form);
  expect(previewSale).toHaveBeenCalledWith('owner', {
    jurisdiction: 'us',
    methods: { default: 'FIFO' },
    timeZone: 'America/New_York',
    currency: 'USD',
    openingBalanceId: workspace.openingIds.USD,
    priceSnapshotId: workspace.priceId,
    accountId: 'Wallet',
    asset: 'BTC',
    quantity: '1.00000001',
    proceeds: '310.05',
    asOf: '2025-12-31T23:59:00Z',
  });
});
it.each(['07', '07.1', '07.01', '07.001'])(
  'preserves seconds and fractions in a sale time ending in %s',
  async (seconds) => {
    const form = proposedSale();
    const at = '2025-12-31T23:59:' + seconds;
    form.set('at', at);
    await estimateSale(form);
    expect(previewSale).toHaveBeenCalledWith('owner', expect.objectContaining({ asOf: at + 'Z' }));
  },
);
it('asks for refreshed inputs when another tab changes the selected basis', async () => {
  readSession.mockResolvedValue({ ...workspace, openingIds: { USD: null, JPY: null } });
  expect(await estimateSale(proposedSale())).toMatchObject({
    error: expect.stringContaining('settings changed'),
  });
  expect(previewSale).not.toHaveBeenCalled();
});
it.each([
  ['at', '2025-02-30T12:00'],
  ['at', '2025-02-30T12:00:01.001'],
  ['at', '2025-12-31T24:00:00'],
  ['at', '2025-12-31T23:59:60'],
  ['at', '2025-12-31T23:59:00.0001'],
  ['at', '2025-12-31T23:59:00+09:00'],
  ['account', '   '],
  ['account', '🪙'.repeat(129)],
  ['asset', '  fiat:USD  '],
  ['quantity', '0.0'],
  ['asset', 'fiat:USD'],
  ['fee', '-1'],
  ['proceeds', '1e4'],
])('rejects an invalid %s before calling either calculator', async (name, value) => {
  const form = proposedSale();
  form.set(name, value);
  expect(await estimateSale(form)).toMatchObject({ field: name, error: expect.any(String) });
  expect(previewSale).not.toHaveBeenCalled();
});
