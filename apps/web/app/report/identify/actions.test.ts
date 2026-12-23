import { readFileSync } from 'node:fs';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError, type Calculation } from '../../../lib/api-types';
import { reviewLots } from './actions';
import { basisChanges, lotOptions, splitBalance } from './options';

const { calculate, backend, current } = vi.hoisted(() => ({
  calculate: vi.fn(),
  backend: vi.fn(),
  current: vi.fn(),
}));
vi.mock('../../../lib/backend', () => ({ getBackend: backend }));
vi.mock('../../../lib/data', () => ({
  getCalculation: current,
  workspaceReportRequest: () => ({ jurisdiction: 'us', taxYear: 2025 }),
}));

const base: Calculation = JSON.parse(
  readFileSync(
    new URL('../../../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
    'utf8',
  ),
);
const id = base.provenance!.reportId;
const choice = [
  {
    eventId: 'canonical:coinbase:t2',
    asset: 'BTC',
    accountId: 'coinbase',
    reference: 'order-7',
    lots: [{ lotId: 'canonical:coinbase:t1#0', quantity: '0.01' }],
  },
];
const selected = {
  ...base,
  provenance: { ...base.provenance!, reportId: 'b'.repeat(64) },
  specificIdentifications: choice,
};

beforeEach(() => {
  vi.resetAllMocks();
  backend.mockReturnValue({ mode: 'api', readOnly: false, calculate });
  current.mockResolvedValue({
    session: { userId: 'signed-in', jurisdiction: 'us', priceId: null, openingIds: { USD: null } },
    calc: base,
  });
  calculate.mockResolvedValue(selected);
});

it('groups sale rows by event and excludes fees and shortfall descendants', () => {
  const first = base.disposals[0]!;
  const missing = { ...base.lots[0]!, id: 'missing', origin: 'shortfall' };
  const moved = { ...missing, id: 'child', parentLotId: 'missing', origin: 'transfer' };
  const options = lotOptions({
    ...base,
    disposals: [first, { ...first, quantity: '0.005' }, { ...first, kind: 'fee' }],
    lots: [...base.lots, missing, moved],
  });
  expect(options.trades).toMatchObject([{ quantity: '0.015', eventId: first.eventId }]);
  expect(options.lots.map((l) => l.id)).toEqual(base.lots.map((l) => l.id));
});
it('keeps tiny disposal portions when grouping and splitting the same trade', () => {
  const first = base.disposals[0]!;
  const tiny = '0.' + '0'.repeat(99) + '1';
  const whole = '0.01' + '0'.repeat(97) + '1';
  const { trades } = lotOptions({ ...base, disposals: [first, { ...first, quantity: tiny }] });
  expect(trades[0]!.quantity).toBe(whole);
  expect(splitBalance(whole, [{ quantity: '0.01' }])).toEqual({
    status: 'remaining',
    amount: tiny,
  });
  expect(splitBalance('0.01', [{ quantity: tiny }, { quantity: '0.01' }])).toEqual({
    status: 'over',
    amount: tiny,
  });
});
it('prefills only a positive remainder that fits a quantity field', () => {
  expect(splitBalance('1', [{ quantity: '0.75' }])).toEqual({
    status: 'remaining',
    amount: '0.25',
  });
  expect(splitBalance('1', [{ quantity: '0.75' }, { quantity: '0.250' }])).toEqual({
    status: 'balanced',
    amount: '0',
  });
  expect(
    splitBalance('1234', [{ quantity: '0.' + '1'.repeat(126) }])?.amount.length,
  ).toBeGreaterThan(128);
  for (const quantity of ['', '0', '0.00', '1.', '.1', '-3', '0x2', '1e2', '1'.repeat(129)]) {
    expect(splitBalance('1', [{ quantity }])).toBeNull();
  }
});
it('uses the signed-in session for preview, then saves only the reviewed ID', async () => {
  expect(await reviewLots(id, choice)).toEqual({ report: selected });
  expect(calculate).toHaveBeenCalledWith('signed-in', {
    jurisdiction: 'us',
    taxYear: 2025,
    specificIdentifications: choice,
  });
  const archiveReportId = selected.provenance.reportId;
  expect(await reviewLots(id, choice, archiveReportId)).toEqual({ report: selected });
  expect(calculate).toHaveBeenLastCalledWith('signed-in', {
    jurisdiction: 'us',
    taxYear: 2025,
    specificIdentifications: choice,
    archiveReportId,
  });
});
it('rejects a stale baseline, missing input, public demo and wrong jurisdiction before submitting', async () => {
  expect(await reviewLots('a'.repeat(64), choice)).toEqual({ error: 'changed' });
  expect(await reviewLots(id, [])).toEqual({ error: 'invalid' });
  expect(await reviewLots(id, choice, 'x')).toEqual({ error: 'invalid' });
  current.mockResolvedValueOnce({ session: { jurisdiction: 'jp' }, calc: base });
  expect(await reviewLots(id, choice)).toEqual({ error: 'changed' });
  backend.mockReturnValueOnce({ mode: 'demo', readOnly: true });
  expect(await reviewLots(id, choice)).toEqual({ error: 'unavailable' });
  expect(calculate).not.toHaveBeenCalled();
});
it('discards stale responses and unconfirmed choices without exposing raw API errors', async () => {
  calculate
    .mockResolvedValueOnce(base)
    .mockResolvedValueOnce({
      ...selected,
      provenance: {
        ...selected.provenance,
        inputs: { ...selected.provenance.inputs, ledger: 'other' },
      },
    })
    .mockRejectedValueOnce(new ApiError(422, 'invalid_lot_identification', 'private-id'))
    .mockRejectedValueOnce(new ApiError(409, 'report_changed', 'private-id'));
  for (const error of ['changed', 'changed', 'invalid', 'changed'])
    expect(await reviewLots(id, choice)).toEqual({ error });
  expect(await reviewLots(id, choice, 'e'.repeat(64))).toEqual({ error: 'changed' });
});

it('compares exact year-end basis across wallets, including positions entering or leaving the report', () => {
  const row = { ...base.holdings[0]!, accountId: 'one', asset: 'BTC', costBasis: '1.000' };
  const two = { ...row, accountId: 'two' };
  const three = { ...row, asset: 'ETH' };
  const four = { ...row, asset: 'USDT' };
  expect(
    basisChanges(
      [row, two, three],
      [{ ...row, costBasis: '1' }, four, { ...two, costBasis: '1.0000001' }],
    ),
  ).toEqual([
    { accountId: 'two', asset: 'BTC', before: '1.000', after: '1.0000001' },
    { accountId: 'one', asset: 'ETH', before: '1.000', after: '0' },
    { accountId: 'one', asset: 'USDT', before: '0', after: '1.000' },
  ]);
});
const earlierId = 'a'.repeat(64);
const earlierChoice = { ...choice[0]!, eventId: 'trade-2024', reference: 'earlier-record' };
const earlier = {
  ...base,
  taxYear: 2024,
  provenance: { ...base.provenance!, reportId: earlierId },
  specificIdentifications: [earlierChoice],
};
function useArchive(...reports: unknown[]) {
  const download = vi.fn(async () => Response.json(reports.shift() ?? null));
  backend.mockReturnValue({
    mode: 'api',
    readOnly: false,
    calculate,
    downloadSavedCalculation: download,
  });
  return download;
}
it('checks the signed-in archive on preview and again on save, even with no new choices', async () => {
  const download = useArchive(earlier, earlier);
  const output = { ...selected, specificIdentifications: [earlierChoice] };
  calculate.mockResolvedValue(output);
  expect(await reviewLots(id, [], undefined, earlierId)).toEqual({ report: output });
  expect(await reviewLots(id, [], output.provenance.reportId, earlierId)).toEqual({
    report: output,
  });
  expect(download.mock.calls).toEqual([
    ['signed-in', earlierId, true],
    ['signed-in', earlierId, true],
  ]);
  expect(calculate).toHaveBeenLastCalledWith(
    'signed-in',
    expect.objectContaining({
      specificIdentifications: [earlierChoice],
      archiveReportId: output.provenance.reportId,
    }),
  );
});
it('applies the entire verified schedule before current choices and refuses an omitted row', async () => {
  const download = useArchive(earlier, earlier, null);
  const all = [earlierChoice, ...choice];
  const output = { ...selected, specificIdentifications: all };
  calculate.mockResolvedValueOnce(output);
  expect(await reviewLots(id, choice, undefined, earlierId)).toEqual({ report: output });
  expect(calculate).toHaveBeenCalledWith(
    'signed-in',
    expect.objectContaining({ specificIdentifications: all }),
  );
  expect(await reviewLots(id, choice, undefined, earlierId)).toEqual({ error: 'changed' });
  expect(await reviewLots(id, choice, output.provenance.reportId, earlierId)).toEqual({
    error: 'source',
  });
  expect(download).toHaveBeenCalledTimes(3);
  expect(calculate).toHaveBeenCalledTimes(2);
});
it('refuses invalid, wrong-year, mismatched, malformed and overlapping schedules before calculation', async () => {
  const bad = [
    null,
    { ...earlier, taxYear: 2025 },
    { ...earlier, taxYear: 2026 },
    { ...earlier, timeZone: 'Asia/Tokyo' },
    { ...earlier, rulePack: { id: 'jp' } },
    { ...earlier, provenance: base.provenance },
    { ...earlier, specificIdentifications: [] },
    { ...earlier, specificIdentifications: [{ ...earlierChoice, lots: [{}] }] },
    { ...earlier, specificIdentifications: choice },
  ];
  const download = useArchive(...bad);
  for (const from of ['', 'unknown', [earlierId]]) {
    expect(await reviewLots(id, choice, undefined, from as string)).toEqual({ error: 'source' });
  }
  expect(download).not.toHaveBeenCalled();
  for (let i = 0; i < bad.length; i++)
    expect(await reviewLots(id, choice, undefined, earlierId)).toEqual({ error: 'source' });
  expect(calculate).not.toHaveBeenCalled();
});
it('does not fetch a source across a session change or when access is read-only', async () => {
  const download = useArchive(earlier);
  expect(await reviewLots('7'.repeat(64), [], undefined, earlierId)).toEqual({ error: 'changed' });
  backend.mockReturnValue({ mode: 'api', readOnly: true, downloadSavedCalculation: download });
  expect(await reviewLots(id, [], undefined, earlierId)).toEqual({ error: 'unavailable' });
  expect(download).not.toHaveBeenCalled();
  expect(calculate).not.toHaveBeenCalled();
});
