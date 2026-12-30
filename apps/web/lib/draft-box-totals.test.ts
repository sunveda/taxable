import { expect, it } from 'vitest';
import { draftBoxTotals, statementBoxTotals } from '@svdt/importers/worksheet-schedules';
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

it('keeps conditional B adjustments separate even in a shared statement box', () => {
  const columns = {
    box: 'G',
    description: 'example',
    dateAcquired: '2025-01-01',
    dateSold: '2025-02-01',
    proceeds: '15.00',
    costBasis: '20.00',
    adjustmentCode: null,
    adjustment: null,
    gain: '-5.00',
  } as const;
  const row = { sourceLine: 2, status: 'draft', columns } as const;
  const proposal = (sourceLine: number, adjustment: string | null, gain: string) =>
    ({
      sourceLine,
      status: 'verify_basis_correction',
      columns: { ...columns, adjustmentCode: 'B', adjustment, gain },
    }) as const;
  const totals = statementBoxTotals({
    status: 'available',
    entries: [
      proposal(3, '-1.15', '-6.15'),
      row,
      proposal(4, '1.15', '-3.85'),
      { ...row, sourceLine: 5 },
      { sourceLine: 6, status: 'needs_review', reason: 'holding_period' },
    ],
  });
  expect(totals).toEqual([
    {
      box: 'G',
      status: 'draft',
      rows: 2,
      proceeds: '30.00',
      costBasis: '40.00',
      adjustment: null,
      gain: '-10.00',
    },
    {
      box: 'G',
      status: 'verify_basis_correction',
      rows: 2,
      proceeds: '30.00',
      costBasis: '40.00',
      adjustment: '0.00',
      gain: '-10.00',
    },
  ]);
  for (const value of [null, '1e2', '0.009', '']) {
    expect(
      statementBoxTotals({ status: 'available', entries: [row, proposal(3, value, '0')] }),
    ).toBeNull();
  }
  expect(
    statementBoxTotals({
      status: 'available',
      entries: [row, { ...row, sourceLine: 3, columns: { ...columns, adjustment: '0.00' } }],
    }),
  ).toBeNull();
  expect(statementBoxTotals(undefined)).toEqual([]);
  expect(statementBoxTotals({ status: 'unsupported_year', entries: [] })).toEqual([]);
});
