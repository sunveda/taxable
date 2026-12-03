import type { Lot } from './types';

export function indexLots<T extends Pick<Lot, 'id'>>(lots: readonly T[]): Map<string, T | null> {
  const byId = new Map<string, T | null>();
  for (const lot of lots) {
    // An ambiguous id cannot identify a particular acquisition.
    byId.set(lot.id, byId.has(lot.id) ? null : lot);
  }
  return byId;
}

/** Resolve recorded parent references for native and JSON-serialized calculation results. */
export function traceLotHistory<T extends Pick<Lot, 'id' | 'parentLotId'>>(
  lots: readonly T[],
  lotId: string | null,
): { trail: T[]; complete: boolean } {
  const byId = indexLots(lots);
  const trail: T[] = [];
  const visited = new Set<string>();
  let id = lotId;
  while (id != null && !visited.has(id)) {
    const lot = byId.get(id);
    if (!lot) break;
    trail.push(lot);
    visited.add(id);
    id = lot.parentLotId;
  }
  return { trail: trail.reverse(), complete: id === null };
}
