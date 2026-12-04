import { expect, it } from 'vitest';
import { demoBackend } from './demo-backend';

it('shows the actual number of withdrawn fees removed by a corrected demo import', async () => {
  const user = 'corrected-fee-receipt';
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const withdrawal = '2025-02-01T00:00:00Z,withdrawal,move,ETH,1,';
  const source = 'corrections-wallet';
  const upload = (csv: string, account = source) =>
    demoBackend.importCsv(user, {
      account,
      filename: 'ledger.csv',
      content: new TextEncoder().encode(csv),
    });
  const original = [header, withdrawal + 'BTC,0.001'].join('\n');
  const correction = [header, withdrawal + ','].join('\n');
  const before = await demoBackend.getLedgerSummary(user);
  await upload(original);
  expect(await demoBackend.getLedgerSummary(user)).toEqual({
    eventCount: before.eventCount + 2,
    sourceAccountCount: before.sourceAccountCount + 1,
  });
  const feeId = `canonical:${source}:move:fee`;
  const lookup = () => demoBackend.listEvents(user, { eventId: feeId, limit: 1 });
  const exportedFees = await (
    await demoBackend.exportLedger(user, 'csv', { kind: 'fee', account: source })
  ).text();
  const duplicate = await upload([header, withdrawal + ',', withdrawal + ','].join('\n'));
  expect(duplicate.conflicts).toEqual([`canonical:${source}:move`]);
  expect((await lookup()).data).toHaveLength(1);
  const fixed = await upload(correction);
  expect((await lookup()).data).toEqual([]);
  expect(fixed.supersededWithdrawalFees).toBe(1);
  expect(await demoBackend.getLedgerSummary(user)).toEqual({
    eventCount: before.eventCount + 1,
    sourceAccountCount: before.sourceAccountCount + 1,
  });
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  expect((await upload(exportedFees, 'other')).conflicts).toEqual([feeId]);
  await upload(exportedFees);
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  expect((await lookup()).data).toHaveLength(1);
});
