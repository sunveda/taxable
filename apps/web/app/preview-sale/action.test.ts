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
it('asks for refreshed inputs when another tab changes the selected basis', async () => {
  readSession.mockResolvedValue({ ...workspace, openingIds: { USD: null, JPY: null } });
  expect(await estimateSale(proposedSale())).toMatchObject({
    error: expect.stringContaining('settings changed'),
  });
  expect(previewSale).not.toHaveBeenCalled();
});
it.each([
  ['at', '2025-02-30T12:00'],
  ['quantity', '0.0'],
  ['asset', 'fiat:USD'],
  ['fee', '-1'],
  ['proceeds', '1e4'],
])('rejects an invalid %s before calling either calculator', async (name, value) => {
  const form = proposedSale();
  form.set(name, value);
  expect(await estimateSale(form)).toHaveProperty('error');
  expect(previewSale).not.toHaveBeenCalled();
});
