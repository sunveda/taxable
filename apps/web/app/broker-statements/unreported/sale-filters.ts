import type { UnreportedWorksheet } from '../../../lib/broker-statements';

type Entry = UnreportedWorksheet['entries'][number];

function outcome(entry: Entry) {
  return entry.status === 'needs_review' ? entry.reason : entry.status;
}

// Filter only the local display. The report remains complete, and a hidden
// check must never be silently applied or dropped from a confirmation.
export function filterSales(
  entries: Entry[],
  disposals: ReadonlyMap<string, { asset: string; eventId?: string }>,
  selected: ReadonlySet<string>,
  result: string,
  asset: string,
  transaction = '',
) {
  const counts = new Map<ReturnType<typeof outcome>, number>();
  const lots = new Map<string, number>();
  const assets = new Map<string, number>();
  const visible = new Set<Entry>();
  let visibleSelected = 0;
  for (const entry of entries) {
    const status = outcome(entry);
    counts.set(status, (counts.get(status) ?? 0) + 1);
    const disposal = disposals.get(entry.disposalId);
    const symbol = disposal?.asset;
    const eventId = disposal?.eventId;
    if (eventId) lots.set(eventId, (lots.get(eventId) ?? 0) + 1);
    if (symbol) assets.set(symbol, (assets.get(symbol) ?? 0) + 1);
    const checked = entry.status === 'awaiting_confirmation' && selected.has(entry.reviewKey);
    if (transaction && transaction !== eventId) continue;
    if (asset && symbol !== asset) continue;
    if (result === 'draft-I' || result === 'draft-L') {
      if (entry.status !== 'draft' || result !== 'draft-' + entry.columns.box) continue;
    } else if (result === 'selected' ? !checked : result && status !== result) continue;
    visible.add(entry);
    if (checked) visibleSelected++;
  }
  const hidden = selected.size - visibleSelected;
  return { counts, assets, lots, visible, hidden, canConfirm: selected.size > 0 && hidden === 0 };
}
