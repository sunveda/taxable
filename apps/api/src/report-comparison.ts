import { verifyReport } from './report-provenance';

type Change =
  | { path: string; change: 'added'; after: unknown }
  | { path: string; change: 'removed'; before: unknown }
  | { path: string; change: 'modified'; before: unknown; after: unknown };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Paths follow JSON Pointer escaping, including when an asset or account contains a slash. */
function compareValues(before: unknown, after: unknown, path: string, changes: Change[]) {
  if (before === after) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const item = path + '/' + i;
      if (i >= before.length) changes.push({ path: item, change: 'added', after: after[i] });
      else if (i >= after.length)
        changes.push({ path: item, change: 'removed', before: before[i] });
      else compareValues(before[i], after[i], item, changes);
    }
  } else if (object(before) && object(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      const item = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
      if (!Object.hasOwn(before, key))
        changes.push({ path: item, change: 'added', after: after[key] });
      else if (!Object.hasOwn(after, key))
        changes.push({ path: item, change: 'removed', before: before[key] });
      else compareValues(before[key], after[key], item, changes);
    }
  } else {
    changes.push({ path, change: 'modified', before, after });
  }
}

export function compareReports(before: unknown, after: unknown) {
  const previous = verifyReport(before);
  const current = verifyReport(after);
  const keys = Object.keys(
    previous.provenance.inputs,
  ) as (keyof typeof previous.provenance.inputs)[];
  const changes: Change[] = [];
  if (previous.provenance.outputHash !== current.provenance.outputHash)
    compareValues(previous.payload, current.payload, '', changes);
  return {
    before: previous.provenance.reportId,
    after: current.provenance.reportId,
    changedInputs: keys.filter(
      (key) => previous.provenance.inputs[key] !== current.provenance.inputs[key],
    ),
    changes,
  };
}
