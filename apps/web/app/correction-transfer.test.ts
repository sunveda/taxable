import { ApiError } from '../lib/api-types';
import { ENGINE_VERSION } from '@svdt/tax-engine';
import { beforeEach, expect, it, vi } from 'vitest';
import { addOverride } from './actions';

const { write, read, calculate, redirect } = vi.hoisted(() => ({
  write: vi.fn(),
  read: vi.fn(),
  calculate: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock('../lib/backend', () => ({ getBackend: () => ({ addOverride: write, listEvents: read }) }));
vi.mock('../lib/session', () => ({
  getSession: async () => ({ userId: 'owner', jurisdiction: 'us', timeZone: 'UTC' }),
}));
vi.mock('../lib/data', () => ({ reportForSession: calculate }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));

const pair = {
  transferId: 'pair',
  withdrawalId: 'out & +',
  depositId: 'in',
  evidence: { asset: 'BTC' },
};
const inputs = { ledger: 'a'.repeat(64), overrides: 'b'.repeat(64) };
const report = {
  engineVersion: ENGINE_VERSION,
  reportingCurrency: 'USD',
  provenance: { reportId: 'seen', inputs },
  transferMatches: [pair],
};
beforeEach(() => {
  vi.resetAllMocks();
  calculate.mockResolvedValue(report);
});

function submit(fields: Record<string, string> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    type: 'classify_withdrawal',
    as: 'spent',
    eventId: pair.withdrawalId,
    reportCurrency: 'USD',
    matchedTransfer: 'pair',
    matchedReport: 'seen',
    ...fields,
  }))
    form.set(key, value);
  return addOverride(null, form);
}

it('records the spend against the exact withdrawal and follows its history after the split', async () => {
  await submit({ proceeds: '0', note: '  Separate purchase ' });
  expect(calculate).toHaveBeenCalledWith(expect.objectContaining({ userId: 'owner' }));
  expect(write).toHaveBeenCalledWith('owner', {
    match: { ...inputs, transferId: pair.transferId, currency: 'USD' },
    eventId: pair.withdrawalId,
    action: { type: 'classify_withdrawal', as: 'spent', proceeds: '0', currency: 'USD' },
    note: 'Separate purchase',
  });
  expect(redirect).toHaveBeenCalledWith('/fixes?eventId=out+%26+%2B');
});

it('preserves the cross-report meaning of an unpriced spend but checks the report currency first', async () => {
  expect(await submit({ reportCurrency: 'JPY' })).toBe('currencyChanged');
  expect(write).not.toHaveBeenCalled();
  await submit();
  expect(write).toHaveBeenCalledWith('owner', {
    match: { ...inputs, transferId: pair.transferId, currency: 'USD' },
    eventId: pair.withdrawalId,
    action: { type: 'classify_withdrawal', as: 'spent' },
  });
});

it('checks the original receipt date and records a dated basis on the deposit only', async () => {
  read.mockResolvedValue({
    data: [
      {
        id: 'in',
        event: { id: 'in', kind: 'external_deposit', timestamp: '2025-01-01T01:00:00Z' },
      },
    ],
  });
  const fields = { type: 'set_cost_basis', eventId: 'in', costBasis: '120.001' };
  expect(await submit({ ...fields, acquiredAt: '2025-01-02' })).toBe('acquiredAfterReceipt');
  expect(write).not.toHaveBeenCalled();
  await submit({ ...fields, acquiredAt: '2025-01-01' });
  expect(write).toHaveBeenCalledWith('owner', {
    match: { ...inputs, transferId: pair.transferId, currency: 'USD' },
    eventId: 'in',
    action: {
      type: 'set_cost_basis',
      costBasis: '120.001',
      currency: 'USD',
      acquiredAt: '2025-01-01T01:00:00.000Z',
    },
  });
  expect(redirect).toHaveBeenCalledWith('/fixes?eventId=in');
});

it('rejects stale calculations, older engines, missing evidence and a moved or vanished pair', async () => {
  for (const change of [
    { provenance: { reportId: 'other' } },
    { engineVersion: '0.12.0' },
    { reportingCurrency: 'JPY' },
    { transferMatches: [] },
    { transferMatches: [{ ...pair, evidence: null }] },
    { transferMatches: [{ ...pair, withdrawalId: 'other' }] },
  ]) {
    calculate.mockResolvedValueOnce({ ...report, ...change });
    expect(await submit()).toBe('matchChanged');
  }
  calculate.mockRejectedValueOnce(new Error('offline'));
  expect(await submit()).toBe('matchUnavailable');
  expect(write).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});

it('rejects wrong legs, incompatible actions and incomplete pair references', async () => {
  for (const fields of [
    { eventId: 'in' },
    { type: 'set_cost_basis', costBasis: '0' },
    { as: 'own_wallet' },
    { type: 'revoke', overrideId: 'a' },
    { matchedTransfer: 'other' },
    { matchedReport: '' },
    { matchedTransfer: '' },
  ]) {
    expect(await submit(fields)).toBe('matchChanged');
  }
  expect(write).not.toHaveBeenCalled();
});

it('never retries a rejected correction through the ordinary endpoint', async () => {
  for (const [status, code, expected] of [
    [409, 'match_changed', 'matchChanged'],
    [404, 'missing', 'matchUnavailable'],
    [405, 'method', 'matchUnavailable'],
  ] as const) {
    write.mockRejectedValueOnce(new ApiError(status, code, 'rejected'));
    expect(await submit({ ledger: 'forged', overrides: 'forged' })).toBe(expected);
    expect(write).toHaveBeenCalledExactlyOnceWith(
      'owner',
      expect.objectContaining({
        match: { ...inputs, transferId: pair.transferId, currency: 'USD' },
      }),
    );
    write.mockClear();
  }
  calculate.mockResolvedValueOnce({ ...report, provenance: { reportId: 'seen' } });
  expect(await submit()).toBe('matchUnavailable');
  expect(write).not.toHaveBeenCalled();
  expect(redirect).not.toHaveBeenCalled();
});
