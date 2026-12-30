import { expect, it } from 'vitest';
import { draftBoxTotals } from './draft-box-totals';
import type { UnreportedWorksheet } from './broker-statements';
function draft(
  disposalId: string,
  box: 'I' | 'L',
  proceeds: string,
  costBasis: string,
  gain: string,
): UnreportedWorksheet['entries'][number] {
  return {
    disposalId,
    status: 'draft',
    columns: {
      box,
      proceeds,
      costBasis,
      gain,
      adjustment: null,
      adjustmentCode: null,
      dateAcquired: '2024-01-02',
      dateSold: '2025-01-01',
      description: 'example',
    },
  };
}
it('adds confirmed columns by box using exact cents in stable order', () => {
  const other: UnreportedWorksheet['entries'] = [
    { disposalId: 'e', status: 'reported' },
    { disposalId: 'f', status: 'needs_review', reason: 'engine_issue' },
    { disposalId: 'g', status: 'awaiting_confirmation', reviewKey: 'sample' },
  ];
  expect(draftBoxTotals(other)).toEqual([]);
  expect(
    draftBoxTotals([
      ...other,
      draft('a', 'L', '2.1', '2.11', '-0.01'),
      draft('b', 'I', '9007199254740993.01', '0.02', '9007199254740992.99'),
      draft('c', 'I', '0.99', '1', '-0.01'),
      draft('d', 'L', '1', '1', '-0.00'),
    ]),
  ).toEqual([
    {
      box: 'I',
      rows: 2,
      proceeds: '9007199254740994.00',
      costBasis: '1.02',
      gain: '9007199254740992.98',
    },
    { box: 'L', rows: 2, proceeds: '3.10', costBasis: '3.11', gain: '-0.01' },
  ]);
  // Preserve the draft's own rounded gain column.
  expect(draftBoxTotals([draft('h', 'L', '0.10', '0.10', '0.01')])?.[0]?.gain).toBe('0.01');
});
it.each(['1e2', '-', '0.001', '1,000.00', ' 2', '1.2.3', 'NaN'])(
  'never publishes partial totals for %s',
  (bad) => {
    expect(
      draftBoxTotals([draft('a', 'I', '1', '0', '1'), draft('b', 'L', '2', '1', bad)]),
    ).toBeNull();
  },
);
