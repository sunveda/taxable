import type { UnreportedWorksheet } from '../../../lib/broker-statements';

// The API consumes review keys. Match the returned drafts to the disposal IDs
// those keys represented on the worksheet the user actually reviewed.
export function matchesDrafts(
  before: UnreportedWorksheet,
  selected: ReadonlySet<string>,
  after: UnreportedWorksheet,
): boolean {
  if (!selected.size || before.accountName !== after.accountName) return false;
  const statements = new Set(before.statementIds);
  if (
    statements.size !== before.statementIds.length ||
    after.statementIds.length !== statements.size ||
    !after.statementIds.every((id) => statements.delete(id))
  )
    return false;
  const remaining = new Set(selected);
  const expected = new Set<string>();
  for (const row of before.entries) {
    if (row.status !== 'awaiting_confirmation' || !selected.has(row.reviewKey)) continue;
    if (!remaining.delete(row.reviewKey) || expected.has(row.disposalId)) return false;
    expected.add(row.disposalId);
  }
  if (remaining.size) return false;
  for (const row of after.entries) {
    if (row.status === 'draft' && !expected.delete(row.disposalId)) return false;
    if (row.status === 'awaiting_confirmation' && selected.has(row.reviewKey)) return false;
  }
  return expected.size === 0;
}
