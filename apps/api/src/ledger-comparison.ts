import { isDeepStrictEqual } from 'node:util';
import { LedgerExport } from './ledger-export';

function archive(input: unknown, side: 'Before' | 'After') {
  const result = LedgerExport.safeParse(input);
  // Zod strips unknown properties by default. Never silently discard a difference.
  if (!result.success || !isDeepStrictEqual(input, result.data))
    throw new Error(`${side} must be a full svdt-ledger-v1 JSON export.`);
  const { events, imports, overrides } = result.data;
  for (const rows of [events, imports, overrides]) {
    const ids = new Set<string>();
    for (const { id } of rows) {
      if (!id.trim() || ids.has(id)) throw new Error(`${side} contains blank or duplicate IDs.`);
      ids.add(id);
    }
  }
  const sources = new Map(imports.map((row) => [row.id, row]));
  const brokenEventLinks = events.filter((row) => {
    const source = sources.get(row.importId);
    return row.id !== row.event.id || !source || source.importerId !== row.importerId;
  }).length;
  return { events, imports, overrides, brokenEventLinks };
}

function compareRows(before: { id: string }[], after: { id: string }[]) {
  const byId = new Map(after.map((row, position) => [row.id, { row, position }]));
  let missing = 0;
  let changed = 0;
  let reordered = false;
  let previous = -1;
  for (const row of before) {
    const current = byId.get(row.id);
    if (!current) {
      missing++;
      continue;
    }
    if (!isDeepStrictEqual(row, current.row)) changed++;
    // Compare only shared IDs, so inserting one row does not move every subsequent row.
    if (current.position < previous) reordered = true;
    previous = current.position;
  }
  return {
    before: before.length,
    after: after.length,
    missing,
    added: after.length - (before.length - missing),
    changed,
    reordered,
  };
}

/** Keep filenames, event IDs, correction notes and financial values out of terminal output. */
export function compareLedgerExports(beforeInput: unknown, afterInput: unknown) {
  const before = archive(beforeInput, 'Before');
  const after = archive(afterInput, 'After');
  if (!before.events.length) throw new Error('Before must contain at least one transaction.');
  const events = compareRows(before.events, after.events);
  const imports = compareRows(before.imports, after.imports);
  const overrides = compareRows(before.overrides, after.overrides);
  const brokenEventLinks = { before: before.brokenEventLinks, after: after.brokenEventLinks };
  const match =
    !brokenEventLinks.before &&
    !brokenEventLinks.after &&
    [events, imports, overrides].every((r) => !r.missing && !r.added && !r.changed && !r.reordered);
  return { match, events, imports, overrides, brokenEventLinks };
}
