import type { BrokerStatementLine } from '@svdt/domain';
import { describe, expect, it } from 'vitest';
import { compareStatementRows } from '../src/statement-diff';

const row = (
  sourceLine: number,
  overrides: Partial<BrokerStatementLine> = {},
): BrokerStatementLine => ({
  sourceLine,
  kind: 'sale',
  asset: 'BTC',
  quantity: '0.1',
  proceeds: '50',
  costBasis: null,
  coverage: 'unknown',
  basisReported: null,
  dateSold: '2025-01-03',
  dateAcquired: null,
  ...overrides,
});

describe('comparing saved statement rows', () => {
  it('matches reordered and duplicated rows one-for-one and ignores decimal spelling', () => {
    const result = compareStatementRows(
      [row(2), row(3), row(4, { asset: 'ETH' })],
      [row(2, { asset: 'ETH' }), row(7, { quantity: '00.1000', proceeds: '50.00' })],
    );
    expect(result.unchanged).toBe(2);
    expect(
      result.differences.map((change) => [change.before?.sourceLine, change.after?.sourceLine]),
    ).toEqual([[3, undefined]]);
  });
  it('compares only changed fields for a unique sale, including unreported versus zero and false', () => {
    const first = row(2, { saleTransactionId: 'tx-1', quantity: '1.' + '0'.repeat(65) + '1' });
    const second = {
      ...first,
      sourceLine: 7,
      quantity: '1.' + '0'.repeat(65) + '2',
      costBasis: '0',
      basisReported: false,
    };
    expect(compareStatementRows([first], [second])).toEqual({
      unchanged: 0,
      differences: [
        { before: first, after: second, fields: ['quantity', 'costBasis', 'basisReported'] },
      ],
    });
  });
  it('leaves unkeyed, aggregate and repeated-ID changes separate even after exact matches', () => {
    for (const variant of [
      {},
      { kind: 'aggregate' as const, saleTransactionId: 'batch' },
      { saleTransactionId: 'shared' },
    ]) {
      const first = row(2, variant);
      const other = row(3, { ...variant, asset: 'ETH' });
      const second = { ...first, proceeds: '75' };
      const { unchanged, differences } = compareStatementRows([first, other], [other, second]);
      expect(unchanged).toBe(1);
      expect(differences.map((change) => [change.before, change.after])).toEqual([
        [first, undefined],
        [undefined, second],
      ]);
    }
  });
  it('treats a transaction ID also used by an aggregate as ambiguous', () => {
    const sale = row(2, { saleTransactionId: 'shared' });
    const aggregate = row(4, { saleTransactionId: 'shared', kind: 'aggregate' });
    const corrected = { ...sale, costBasis: '39' };
    const { differences } = compareStatementRows([sale, aggregate], [corrected, aggregate]);
    expect(differences.map((change) => [change.before, change.after])).toEqual([
      [sale, undefined],
      [undefined, corrected],
    ]);
  });
});
