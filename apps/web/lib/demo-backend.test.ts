import { expect, it } from 'vitest';
import { demoBackend } from './demo-backend';

it('shows the actual number of withdrawn fees removed by a corrected demo import', async () => {
  const user = 'corrected-fee-receipt';
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const withdrawal = '2025-02-01T00:00:00Z,withdrawal,move,ETH,1,';
  const upload = (csv: string, account = 'wallet') =>
    demoBackend.importCsv(user, {
      account,
      filename: 'ledger.csv',
      content: new TextEncoder().encode(csv),
    });
  const original = [header, withdrawal + 'BTC,0.001'].join('\n');
  const correction = [header, withdrawal + ','].join('\n');
  await upload(original);
  const feeId = 'canonical:wallet:move:fee';
  const lookup = () => demoBackend.listEvents(user, { eventId: feeId, limit: 1 });
  const exportedFees = await (
    await demoBackend.exportLedger(user, 'csv', { kind: 'fee', account: 'wallet' })
  ).text();
  const duplicate = await upload([header, withdrawal + ',', withdrawal + ','].join('\n'));
  expect(duplicate.conflicts).toEqual(['canonical:wallet:move']);
  expect((await lookup()).data).toHaveLength(1);
  const fixed = await upload(correction);
  expect((await lookup()).data).toEqual([]);
  expect(fixed.supersededWithdrawalFees).toBe(1);
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  expect((await upload(exportedFees, 'other')).conflicts).toEqual([feeId]);
  await upload(exportedFees);
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  expect((await lookup()).data).toHaveLength(1);
});
