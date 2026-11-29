import { calculate } from '@svdt/tax-engine';
import { us } from '@svdt/rule-packs';
import { describe, expect, it } from 'vitest';
import { importCsv, matchTransfers } from '../src';
import { bitcoinAddress, captureBitcoinAddress } from '../src/formats/bitcoin';

const address = '1FhNPRh1TxVidoKkWFEpdmK5RXw9vG1KUb';
const context = { accountId: 'cold' };
const tip = 'a'.repeat(64);
const output = (value: number, ours: boolean) => ({
  value,
  scriptpubkey_address: ours ? address : 'another-address',
});
const input = (value: number, ours: boolean) => ({
  is_coinbase: false,
  prevout: output(value, ours),
});
function transaction(
  i: number,
  vin: { is_coinbase: boolean; prevout: ReturnType<typeof output> | null }[],
  vout: ReturnType<typeof output>[],
  fee: number,
) {
  return {
    txid: i.toString(16).padStart(64, '0'),
    vin,
    vout,
    fee,
    status: {
      confirmed: true,
      block_time: 1500000000 + i,
      block_hash: tip,
      block_height: 200000 + i,
    },
  };
}
const incoming = (i: number) => transaction(i, [input(12, false)], [output(10, true)], 2);
async function capture(
  txs: ReturnType<typeof transaction>[],
  opts: { tipChanged?: boolean; truncate?: boolean } = {},
) {
  const funded = txs.flatMap((tx) => tx.vout).filter((v) => v.scriptpubkey_address === address);
  const spent = txs
    .flatMap((tx) => tx.vin)
    .flatMap((v) => (v.prevout ? [v.prevout] : []))
    .filter((v) => v.scriptpubkey_address === address);
  const stats = {
    tx_count: txs.length,
    funded_txo_count: funded.length,
    spent_txo_count: spent.length,
    funded_txo_sum: funded.reduce((s, v) => s + v.value, 0),
    spent_txo_sum: spent.reduce((s, v) => s + v.value, 0),
  };
  let tips = 0;
  return captureBitcoinAddress(address, async (path) => {
    if (path === 'blocks/tip/hash')
      return (++tips === 2 && opts.tipChanged ? 'b'.repeat(64) : tip) + '\n';
    if (path === 'address/' + address) return JSON.stringify({ address, chain_stats: stats });
    if (path === 'address/' + address + '/txs/chain') return JSON.stringify(txs.slice(0, 25));
    if (path === 'address/' + address + '/txs/chain/' + txs[24]?.txid)
      return JSON.stringify(opts.truncate ? [] : txs.slice(25));
    throw new Error('Unexpected path ' + path);
  });
}
describe('Bitcoin mainnet address import', () => {
  it('retains change, separates the fee, and flags ambiguous or coinbase transactions', async () => {
    const page = [
      transaction(1, [input(100, true)], [output(45, false), output(50, true)], 5),
      transaction(2, [input(10, true), input(10, false)], [output(18, false)], 2),
      transaction(3, [{ is_coinbase: true, prevout: null }], [output(1, true)], 0),
      transaction(4, [input(10, true)], [output(10, true)], 0),
    ];
    const result = importCsv(await capture(page), context);
    expect(result.events).toMatchObject([
      { kind: 'external_withdrawal', sent: { quantity: '0.00000045' } },
      { kind: 'fee', fee: { quantity: '0.00000005' } },
      { kind: 'external_deposit', received: { quantity: '0.00000001' } },
    ]);
    expect(result.stats).toEqual({ rows: 4, imported: 2, skipped: 1 });
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining(page[1]!.txid),
      expect.stringContaining(page[2]!.txid),
    ]);
  });
  it('follows the last confirmed txid and rejects a missing page or changing tip', async () => {
    const txs = Array.from({ length: 26 }, (_, i) => incoming(i + 1));
    const first = importCsv(await capture(txs.slice(1)), context);
    const full = importCsv(await capture(txs), context);
    expect(full.events.slice(1)).toEqual(
      first.events.map((e, i) => ({ ...e, sourceRef: full.events[i + 1]!.sourceRef })),
    );
    expect(full.events).toHaveLength(26);
    await expect(capture(txs, { truncate: true })).rejects.toThrow(/Incomplete/);
    await expect(capture(txs, { tipChanged: true })).rejects.toThrow(/tip changed/);
  });
  it('rejects invalid totals, duplicate transactions, missing tip evidence and unsupported addresses', async () => {
    const snapshot = await capture([incoming(1)]);
    expect(() =>
      importCsv(snapshot.replace('""funded_txo_sum"":10', '""funded_txo_sum"":11'), context),
    ).toThrow(/reconcile/);
    expect(() =>
      importCsv(snapshot.replace(/,"blocks\/tip\/hash",(?=[^,]*$)/, ',"absent",'), context),
    ).toThrow(/Missing/);
    const duplicate = await capture([incoming(1), incoming(1)]);
    expect(() => importCsv(duplicate, context)).toThrow(/Repeated/);
    const invalid = await capture([{ ...incoming(1), fee: 100 }]);
    expect(() => importCsv(invalid, context)).toThrow(/miner fee/);
    for (const bad of [
      'xpub' + '1'.repeat(100),
      'tb1' + 'a'.repeat(30),
      'bc1Aacdefghjkpq',
      '../tx',
    ])
      expect(() => bitcoinAddress(bad)).toThrow();
  });
});

it('reserves a Bitcoin output for its recipient ahead of heuristic exchange matches', () => {
  const base = { timestamp: '2020-01-01T00:00:00Z' };
  const amount = { asset: 'BTC', quantity: '1' };
  const txid = 'e'.repeat(64);
  const withdrawal = {
    ...base,
    id: 'bitcoin:sender:out:' + txid + ':0',
    accountId: 'sender',
    kind: 'external_withdrawal' as const,
    sent: amount,
  };
  const deposit = {
    ...base,
    id: 'bitcoin:recipient:in:' + txid + ':0',
    accountId: 'recipient',
    kind: 'external_deposit' as const,
    received: amount,
  };
  const unrelated = { ...deposit, id: 'bitcoin:other:in:' + txid + ':1', accountId: 'other' };
  const internal = matchTransfers([withdrawal, { ...deposit, accountId: withdrawal.accountId }]);
  expect(internal.matches).toHaveLength(1);
  const acquisition = {
    ...deposit,
    id: 'original-lot',
    acquiredAt: '2019-12-01T00:00:00Z',
    timestamp: '2019-12-01T00:00:00Z',
    accountId: withdrawal.accountId,
    costBasis: { amount: '42', currency: 'USD' },
  };
  const baseline = calculate({ rulePack: us, taxYear: 2025, events: [acquisition], prices: [] });
  const result = calculate({
    rulePack: us,
    taxYear: 2025,
    events: [acquisition, ...internal.events],
    prices: [],
  });
  expect(result.issues).toEqual([]);
  expect(result.holdings).toEqual(baseline.holdings);
  expect(result.lots).toEqual(baseline.lots);
  // Exact chain evidence still applies to the remaining leg after an explicit correction.
  const exchangeWithdrawal = { ...withdrawal, id: 'exchange-out', accountId: 'exchange' };
  const exchangeDeposit = { ...deposit, id: 'exchange-in', accountId: 'exchange' };
  expect(
    matchTransfers([withdrawal, deposit, exchangeWithdrawal], {
      spentWithdrawalIds: new Set([withdrawal.id]),
    }).matches,
  ).toEqual([]);
  expect(
    matchTransfers([
      withdrawal,
      { ...deposit, kind: 'income', incomeType: 'mining' },
      exchangeDeposit,
    ]).matches,
  ).toEqual([]);
  expect(matchTransfers([withdrawal, unrelated]).matches).toEqual([]);
  expect(
    matchTransfers([{ ...withdrawal, id: 'a-exchange' }, deposit, withdrawal]).matches,
  ).toMatchObject([{ withdrawalId: withdrawal.id, depositId: deposit.id }]);
  expect(matchTransfers([withdrawal, { ...deposit, id: 'exchange-deposit' }]).matches).toHaveLength(
    1,
  );
});
