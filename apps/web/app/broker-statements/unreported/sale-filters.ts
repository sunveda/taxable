import type { UnreportedWorksheet } from '../../../lib/broker-statements';

type Entry = UnreportedWorksheet['entries'][number];

function outcome(entry: Entry) {
  return entry.status === 'needs_review' ? entry.reason : entry.status;
}

// Filter only the local display. The report remains complete, and a hidden
// check must never be silently applied or dropped from a confirmation.
export function filterSales(
  entries: Entry[],
  disposals: ReadonlyMap<string, { asset: string }>,
  selected: ReadonlySet<string>,
  result: string,
  asset: string,
) {
  const counts = new Map<ReturnType<typeof outcome>, number>();
  const assets = new Map<string, number>();
  const visible = new Set<Entry>();
  let visibleSelected = 0;
  for (const entry of entries) {
    const status = outcome(entry);
    counts.set(status, (counts.get(status) ?? 0) + 1);
    const symbol = disposals.get(entry.disposalId)?.asset;
    if (symbol) assets.set(symbol, (assets.get(symbol) ?? 0) + 1);
    const checked = entry.status === 'awaiting_confirmation' && selected.has(entry.reviewKey);
    if (asset && symbol !== asset) continue;
    if (result === 'selected' ? !checked : result && status !== result) continue;
    visible.add(entry);
    if (checked) visibleSelected++;
  }
  const hidden = selected.size - visibleSelected;
  return { counts, assets, visible, hidden, canConfirm: selected.size > 0 && hidden === 0 };
}
