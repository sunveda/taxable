import { verifyReport } from './report-provenance';

type Change =
  | { path: string; change: 'added'; after: unknown }
  | { path: string; change: 'removed'; before: unknown }
  | { path: string; change: 'modified'; before: unknown; after: unknown };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Paths follow JSON Pointer escaping, including when an asset or account contains a slash. */
function compareValues(
  before: unknown,
  after: unknown,
  path: string,
  emit: (change: Change) => void,
) {
  if (before === after) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const item = path + '/' + i;
      if (i >= before.length) emit({ path: item, change: 'added', after: after[i] });
      else if (i >= after.length) emit({ path: item, change: 'removed', before: before[i] });
      else compareValues(before[i], after[i], item, emit);
    }
  } else if (object(before) && object(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      const item = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
      if (!Object.hasOwn(before, key)) emit({ path: item, change: 'added', after: after[key] });
      else if (!Object.hasOwn(after, key))
        emit({ path: item, change: 'removed', before: before[key] });
      else compareValues(before[key], after[key], item, emit);
    }
  } else {
    emit({ path, change: 'modified', before, after });
  }
}

function compare(
  before: unknown,
  after: unknown,
  emit: (change: Change) => void,
  expected?: { before: string; after: string },
) {
  const previous = verifyReport(before, expected?.before);
  const current = verifyReport(after, expected?.after);
  const keys = Object.keys(
    previous.provenance.inputs,
  ) as (keyof typeof previous.provenance.inputs)[];
  if (previous.provenance.outputHash !== current.provenance.outputHash)
    compareValues(previous.payload, current.payload, '', emit);
  return {
    before: previous.provenance.reportId,
    after: current.provenance.reportId,
    changedInputs: keys.filter(
      (key) => previous.provenance.inputs[key] !== current.provenance.inputs[key],
    ),
  };
}

export function compareReports(before: unknown, after: unknown) {
  const changes: Change[] = [];
  const result = compare(before, after, (change) => changes.push(change));
  return { ...result, changes };
}

export function compareSavedReports(
  before: unknown,
  after: unknown,
  expected: { before: string; after: string },
  pageOffset: number | null,
) {
  const changes: Change[] = [];
  let totalChanges = 0;
  const result = compare(
    before,
    after,
    (change) => {
      if (pageOffset === null || (totalChanges >= pageOffset && changes.length < 50))
        changes.push(change);
      totalChanges++;
    },
    expected,
  );
  const end = (pageOffset ?? 0) + changes.length;
  return { ...result, changes, totalChanges, nextOffset: end < totalChanges ? end : null };
}
