import { it, expect } from 'vitest';
import { reviewTokens, tokenEvidence } from './ether-spam';

function credit(others = 10, asset = '1:first', sentRaw = '0', receivedRaw = '100') {
  return {
    counterparty: 'source',
    otherRecipients: { [asset]: others },
    receipt: {
      page: 1,
      row: 1,
      gasUsed: '1',
      effectiveGasPriceWei: '1',
      executionFeeWei: '1',
      payer: 'other' as const,
      logCount: 12,
      movements: [{ asset, receivedRaw, sentRaw, netRaw: '100', logIndices: ['1'] }],
    },
  };
}
const auto = (rows: Parameters<typeof tokenEvidence>[0]) =>
  reviewTokens(tokenEvidence(rows), new Map())[0];
it('requires ten other addresses in every receipt, without pooling unrelated distributions', () => {
  expect(auto([credit(13), credit(10)])).toMatchObject({ spam: true, receipts: 2, others: 10 });
  expect(auto([credit(9), credit(14)])?.spam).toBe(false);
  expect(auto([credit(5), credit(5)])?.spam).toBe(false);
  expect(auto([credit(), { counterparty: 'missing' }])?.spam).toBe(false);
});
it('vetoes wallet-paid transactions, zero-only credits, debits and direct interactions in either order', () => {
  const wallet = { ...credit(), receipt: { ...credit().receipt, payer: 'wallet' as const } };
  for (const row of [
    wallet,
    credit(15, '1:first', '1'),
    credit(11, '1:first', '0', '0'),
    { ...wallet, counterparty: 'first', receipt: { ...wallet.receipt, movements: [] } },
  ]) {
    expect(auto([row, credit()])?.spam).toBe(false);
    expect(auto([credit(), row])?.spam).toBe(false);
  }
});
it('allows reversible decisions by full asset only, without mutating evidence', () => {
  const entries = [credit(), credit(0, '1:second'), credit(0, '1:second2')];
  const before = structuredClone(entries);
  const tokens = tokenEvidence(entries);
  const rows = reviewTokens(
    tokens,
    new Map([
      ['1:first', 'keep'],
      ['1:second', 'spam'],
    ]),
  );
  expect(rows.map((t) => t.spam)).toEqual([false, true, false]);
  expect(reviewTokens(tokens, new Map()).map((t) => t.spam)).toEqual([true, false, false]);
  expect(entries).toEqual(before);
});
