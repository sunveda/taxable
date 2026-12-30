import { expect, it } from 'vitest';
import type { UnreportedWorksheet } from '../../../lib/broker-statements';
import { matchesDrafts } from './draft-match';

const before: UnreportedWorksheet = {
  accountName: 'exchange',
  statementIds: ['s1', 's2'],
  entries: ['a', 'b', 'c'].map((disposalId) => ({
    disposalId,
    status: 'awaiting_confirmation',
    reviewKey: 'key-' + disposalId,
  })),
};
const selected = new Set(['key-a', 'key-c']);
function response(...ids: string[]): UnreportedWorksheet {
  return {
    ...before,
    statementIds: ['s2', 's1'],
    entries: ids.map((disposalId) => ({
      disposalId,
      status: 'draft',
      columns: {
        box: 'I',
        description: '1 BTC',
        dateAcquired: '2025-01-01',
        dateSold: '2025-01-02',
        proceeds: '2',
        costBasis: '1',
        gain: '1',
        adjustmentCode: null,
        adjustment: null,
      },
    })),
  };
}
it('allows just the selected lots in any order alongside unselected sales', () => {
  const after = response('c', 'a');
  after.entries.push(before.entries[1]!);
  expect(matchesDrafts(before, selected, after)).toBe(true);
  expect(selected.size).toBe(2);
});
it('rejects ignored, wrong, duplicate and extra confirmations and changed statements', () => {
  for (const after of [
    before,
    response('a'),
    response('a', 'b'),
    response('a', 'a'),
    response('a', 'c', 'b'),
    { ...response('a', 'c'), accountName: 'other' },
    ...[['s1'], ['s2', 's2'], ['s2', 's3'], ['s1', 's2', 's3']].map((statementIds) => ({
      ...response('a', 'c'),
      statementIds,
    })),
  ])
    expect(matchesDrafts(before, selected, after)).toBe(false);
});
it('rejects missing or ambiguous keys and keys still awaiting confirmation', () => {
  const after = response('a', 'c');
  expect(matchesDrafts(before, new Set([...selected, 'unknown']), after)).toBe(false);
  expect(
    matchesDrafts({ ...before, entries: [...before.entries, before.entries[0]!] }, selected, after),
  ).toBe(false);
  after.entries.push(before.entries[0]!);
  expect(matchesDrafts(before, selected, after)).toBe(false);
});
