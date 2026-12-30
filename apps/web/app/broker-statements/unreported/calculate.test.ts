import { expect, it, vi } from 'vitest';
import { ApiError } from '../../../lib/api-types';
import type { Session } from '../../../lib/session';
import { calculateWorksheet } from './calculate';
import { worksheetCopy } from './copy';

const calculate = vi.fn();
vi.mock('../../../lib/backend', () => ({ getBackend: () => ({ mode: 'api', calculate }) }));
const session = {
  userId: 'fixture',
  lang: 'en',
  jurisdiction: 'us',
  taxYear: 2025,
  method: 'FIFO',
  timeZone: null,
  priceId: null,
  openingIds: { USD: null, JPY: null },
} satisfies Session;
const request = { accountName: 'exchange', confirmed: [{ reviewKey: 'ab'.repeat(32) }] };
const tr = worksheetCopy('en');

it.each([408, 429, 500, 502, 503, 504])(
  'offers manual review after HTTP %i without resubmitting',
  async (status) => {
    calculate
      .mockClear()
      .mockRejectedValueOnce(new ApiError(status, 'synthetic', 'internal details'));
    expect(await calculateWorksheet(session, request)).toEqual({
      error: tr.interrupted,
      interrupted: true,
    });
    expect(calculate).toHaveBeenCalledTimes(1);
  },
);

it('retains the interrupted state only for a confirmation with a transport error', async () => {
  const failure = new TypeError('fetch failed', { cause: new Error('connection') });
  calculate.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
  expect(await calculateWorksheet({ ...session, lang: 'ja' }, request)).toEqual({
    error: worksheetCopy('ja').interrupted,
    interrupted: true,
  });
  expect(await calculateWorksheet(session, { ...request, confirmed: [] })).toEqual({
    error: tr.unavailable,
  });
});

it('requires a fresh review for stale keys, access errors and mismatched results', async () => {
  calculate
    .mockRejectedValueOnce(new ApiError(422, 'invalid_request', 'stale key'))
    .mockRejectedValueOnce(new ApiError(422, 'invalid_request', '  '))
    .mockRejectedValueOnce(new ApiError(403, 'forbidden', 'private'))
    .mockResolvedValueOnce({
      taxYear: 2025,
      rulePack: { id: 'us' },
      reportingCurrency: 'USD',
      unreportedSalesWorksheet: { accountName: 'other' },
    });
  expect(await calculateWorksheet(session, request)).toEqual({ error: 'stale key' });
  expect(await calculateWorksheet(session, request)).toEqual({ error: tr.unavailable });
  expect(await calculateWorksheet(session, request)).toEqual({ error: tr.unavailable });
  expect(await calculateWorksheet(session, request)).toEqual({ error: tr.unavailable });
});

it('never accepts unexpected drafts on load, missing confirmations or ambiguous rows', async () => {
  const draft = {
    disposalId: 'sale',
    status: 'draft',
    columns: {
      description: '1 BTC',
      box: 'I',
      dateAcquired: '2025-01-01',
      dateSold: '2025-01-02',
      proceeds: '2',
      costBasis: '1',
      gain: '1',
      adjustment: null,
      adjustmentCode: null,
    },
  };
  const pending = { disposalId: 'sale', status: 'awaiting_confirmation', reviewKey: 'key' };
  const report = (entries: unknown[]) => ({
    taxYear: 2025,
    rulePack: { id: 'us' },
    reportingCurrency: 'USD',
    unreportedSalesWorksheet: { accountName: 'exchange', statementIds: [], entries },
  });
  calculate.mockResolvedValueOnce(report([draft]));
  expect(await calculateWorksheet(session, { accountName: 'exchange' })).toEqual({
    error: tr.mismatch,
  });
  for (const entries of [
    [pending],
    [draft, pending],
    [{ ...draft, columns: null }],
    [{ ...draft, columns: { ...draft.columns, proceeds: '1.234' } }],
    [{ ...draft, columns: { ...draft.columns, gain: '1e3' } }],
    [{ ...draft, columns: { ...draft.columns, gain: '  ' } }],
    [{ ...draft, columns: { ...draft.columns, costBasis: undefined } }],
    [{ ...draft, columns: { ...draft.columns, box: 'X' } }],
    [{ ...draft, columns: { ...draft.columns, adjustment: '10' } }],
    [draft, { ...draft, disposalId: 'other' }],
  ]) {
    calculate.mockResolvedValueOnce(report(entries));
    expect(await calculateWorksheet(session, request)).toEqual({ error: tr.mismatch });
  }
  calculate.mockResolvedValueOnce(report([draft]));
  expect(await calculateWorksheet(session, request)).toEqual({ report: report([draft]) });
});
