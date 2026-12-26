import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../../lib/session';
import { saleSettings } from './settings';
import { estimateSale } from './action';

const { readSession, previewSale, downloadSavedCalculation } = vi.hoisted(() => ({
  readSession: vi.fn(),
  previewSale: vi.fn(),
  downloadSavedCalculation: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('../../lib/session', () => ({ getSession: readSession }));
vi.mock('../../lib/backend', () => ({
  getBackend: () => ({ mode: 'api', previewSale, downloadSavedCalculation }),
}));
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

const reportId = 'c'.repeat(64);
const choices = [
  {
    eventId: 'sale',
    accountId: 'Wallet',
    asset: 'BTC',
    reference: 'private-order',
    lots: [{ lotId: 'buy#0', quantity: '1' }],
  },
];
function replay() {
  const form = proposedSale();
  form.set('reportId', reportId);
  form.set('settings', saleSettings(workspace, 'api', reportId).revision);
  return form;
}
const saved = {
  provenance: { reportId },
  taxYear: 2025,
  timeZone: workspace.timeZone,
  rulePack: { id: 'us' },
  summary: { model: 'us_capital_gains' },
  specificIdentifications: choices,
};
const result = {
  hypothetical: true,
  jurisdiction: 'us',
  accountId: 'Wallet',
  asset: 'BTC',
  quantity: '1.00000001',
  asOf: '2025-12-31T23:59:00Z',
  replayedTrades: 1,
  reportingCurrency: 'USD',
  taxYear: 2025,
};

it('re-reads a verified schedule server-side without returning private references', async () => {
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(saved));
  previewSale.mockResolvedValueOnce(result);
  const form = replay();
  form.set('specificIdentifications', 'forged');
  expect(await estimateSale(form)).toEqual({ preview: result });
  expect(downloadSavedCalculation).toHaveBeenCalledWith('owner', reportId, true);
  expect(previewSale).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({
      specificIdentifications: choices,
      openingBalanceId: workspace.openingIds.USD,
      priceSnapshotId: workspace.priceId,
    }),
  );
});
it.each([
  { replayedTrades: 0 },
  { taxYear: 2024 },
  { asset: 'ETH' },
  { accountId: 'other' },
  { quantity: '2' },
  { hypothetical: false },
  { asOf: '2025-12-31T23:59:01Z' },
])('rejects a conflicting sale response %j', async (conflict) => {
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(saved));
  previewSale.mockResolvedValueOnce({ ...result, ...conflict });
  expect(await estimateSale(replay())).toMatchObject({ error: expect.any(String) });
});
it('never downgrades a missing or mismatched schedule to the default method', async () => {
  const modified = replay();
  modified.delete('reportId');
  expect(await estimateSale(modified)).toMatchObject({ error: expect.any(String) });
  for (const invalid of [
    { ...saved, taxYear: 2024 },
    { ...saved, timeZone: 'UTC' },
    { ...saved, specificIdentifications: [] },
    { ...saved, provenance: { reportId: 'b'.repeat(64) } },
  ]) {
    downloadSavedCalculation.mockResolvedValueOnce(Response.json(invalid));
    expect(await estimateSale(replay())).toMatchObject({ error: expect.any(String) });
  }
  expect(previewSale).not.toHaveBeenCalled();
});
it('uses the local reporting year at the UTC year boundary', async () => {
  const form = replay();
  form.set('at', '2026-01-01T05:00');
  expect(await estimateSale(form)).toMatchObject({ field: 'at' });
  expect(previewSale).not.toHaveBeenCalled();
  form.set('at', '2026-01-01T04:59');
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(saved));
  previewSale.mockResolvedValueOnce({ ...result, asOf: '2026-01-01T04:59:00Z' });
  expect(await estimateSale(form)).toHaveProperty('preview');
});

const pairedResult = {
  ...result,
  costBasisMethod: 'FIFO',
  timeZone: workspace.timeZone,
  proceeds: '310.05',
  sellingCosts: '0',
  gain: '100.000000000000000001',
  costBasis: '210.049999999999999999',
  holdingPeriodGains: { long: '100.000000000000000001', short: null, unknown: null },
  lines: [],
  issues: [],
};
const standardResult = {
  ...pairedResult,
  replayedTrades: 0,
  gain: '100.000000000000000002',
  costBasis: '210.049999999999999998',
  holdingPeriodGains: { long: null, short: '100.000000000000000002', unknown: null },
};
it('asks for both estimates in one request and subtracts without floating point rounding', async () => {
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(saved));
  const preview = { ...pairedResult, withoutSelections: standardResult };
  previewSale.mockResolvedValueOnce(preview);
  const form = replay();
  form.set('compare', 'yes');
  expect(await estimateSale(form)).toEqual({ preview, gainDifference: '-0.000000000000000001' });
  expect(previewSale).toHaveBeenCalledTimes(1);
  expect(previewSale).toHaveBeenCalledWith(
    'owner',
    expect.objectContaining({ compareWithoutSelections: true, specificIdentifications: choices }),
  );
});

it.each([
  null,
  { asOf: '2025-12-31T23:59:01Z' },
  { replayedTrades: 1 },
  { sellingCosts: '23' },
  { proceeds: '300' },
  { timeZone: 'UTC' },
  { costBasisMethod: 'LIFO' },
  { gain: 'NaN' },
  { issues: null },
  { lines: null },
  { holdingPeriodGains: null },
])('refuses an absent or inconsistent comparison %j', async (conflict) => {
  downloadSavedCalculation.mockResolvedValueOnce(Response.json(saved));
  previewSale.mockResolvedValueOnce({
    ...pairedResult,
    ...(conflict && { withoutSelections: { ...standardResult, ...conflict } }),
  });
  const form = replay();
  form.set('compare', 'yes');
  expect(await estimateSale(form)).toMatchObject({ error: expect.any(String) });
});
it('requires a verified saved report for comparison', async () => {
  const form = proposedSale();
  form.set('compare', 'yes');
  expect(await estimateSale(form)).toMatchObject({ error: expect.any(String) });
  expect(previewSale).not.toHaveBeenCalled();
});
