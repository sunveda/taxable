import { isDeepStrictEqual } from 'node:util';
import { isTimeZone } from '@svdt/domain';
import { verifyReport } from './report-provenance';
import { z } from 'zod';
import { ComparedOutcome, type ComparedIssue, type ReportComparison } from './schemas';

const recordedPeriod = z.object({
  rulePack: z.object({ id: z.enum(['us', 'jp']) }),
  taxYear: z.number().int().min(1000).max(9999),
  timeZone: z.string().min(1).max(128).refine(isTimeZone).optional().catch(undefined),
  reportingCurrency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional()
    .catch(undefined),
});

function period(payload: Record<string, unknown>) {
  const saved = recordedPeriod.safeParse(payload).data;
  if (!saved) return null;
  return {
    jurisdiction: saved.rulePack.id,
    taxYear: saved.taxYear,
    ...(saved.timeZone && { timeZone: saved.timeZone }),
    ...(saved.reportingCurrency && { reportingCurrency: saved.reportingCurrency }),
  };
}

type OutcomeChanges = NonNullable<z.infer<typeof ReportComparison>['correctionOutcomes']>;
const outcomes = z.array(
  z.object({
    ...ComparedOutcome.omit({ details: true }).shape,
    overrideId: z.string().min(1),
    eventId: z.string().min(1),
  }),
);
const history = z.array(z.object({ id: z.string(), eventId: z.string() }));

// Older reports can have outcomes without in-year correction details. Never
// infer an evidence link from an outcome alone or include private annotations.
function outcomeIndex(payload: Record<string, unknown>) {
  const parsed = outcomes.safeParse(payload['overrides']);
  if (!parsed.success) return;
  const records = history.safeParse(payload['correctionHistory']);
  const details = new Map<string, string | null>();
  for (const { id, eventId } of records.data ?? []) {
    details.set(id, details.has(id) ? null : eventId);
  }
  const index = new Map<string, { eventId: string; outcome: z.infer<typeof ComparedOutcome> }>();
  for (const { overrideId, eventId, status, reason } of parsed.data) {
    if (index.has(overrideId)) return;
    index.set(overrideId, {
      eventId,
      outcome: {
        status,
        ...(reason !== undefined && { reason }),
        details: overrideId === overrideId.trim() && details.get(overrideId) === eventId,
      },
    });
  }
  return index;
}

function compareOutcomes(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  limit: number,
): OutcomeChanges | undefined {
  const left = outcomeIndex(before);
  const right = outcomeIndex(after);
  if (!left || !right || !(left.size || right.size)) return;
  const summary: OutcomeChanges = { added: 0, removed: 0, changed: 0, rows: [] };
  // Preserve after-report order, followed by removals in before-report order.
  // A reused ID for a different event is not a change to the original decision.
  for (const [overrideId, { eventId, outcome }] of right) {
    const prior = left.get(overrideId);
    const previous = prior?.eventId === eventId ? prior.outcome : null;
    if (previous?.status === outcome.status && previous.reason === outcome.reason) continue;
    if (previous) summary.changed++;
    else summary.added++;
    if (summary.rows.length < limit)
      summary.rows.push({ overrideId, eventId, before: previous, after: outcome });
  }
  for (const [overrideId, { eventId, outcome }] of left) {
    if (right.get(overrideId)?.eventId === eventId) continue;
    summary.removed++;
    if (summary.rows.length < limit)
      summary.rows.push({ overrideId, eventId, before: outcome, after: null });
  }
  return summary;
}

const identifier = z.string().refine((s) => s.trim().length > 0);
const queue = z.array(
  z.object({
    id: identifier,
    kind: identifier,
    eventIds: z.array(identifier),
    asset: identifier.nullable(),
    taxYear: z.number().int(),
    impactKnown: z.boolean(),
  }),
);

function issueIndex(payload: Record<string, unknown>) {
  const issues = queue.safeParse(payload['issues']);
  if (!issues.success) return;
  const seen = new Set<string>();
  const index = new Map<string, { rank: number; issue: z.infer<typeof queue>[number] }>();
  for (const [position, issue] of issues.data.entries()) {
    const { id, kind, eventIds, asset, taxYear } = issue;
    if (seen.has(id)) return;
    seen.add(id);
    index.set(JSON.stringify([id, kind, eventIds, asset, taxYear]), { rank: position + 1, issue });
  }
  return index;
}

function compareQueues(before: Record<string, unknown>, after: Record<string, unknown>) {
  const left = issueIndex(before);
  const right = issueIndex(after);
  if (!left || !right) return;
  let both = 0,
    unknownBefore = 0,
    unknownAfter = 0,
    becameKnown = 0,
    becameUnknown = 0;
  const rows: z.infer<typeof ComparedIssue>[] = [];
  for (const [key, { issue, rank }] of right) {
    const { impactKnown, kind, asset, eventIds } = issue;
    if (!impactKnown) unknownAfter++;
    const previous = left.get(key);
    if (previous) {
      both++;
      if (impactKnown === previous.issue.impactKnown) continue;
      if (impactKnown) becameKnown++;
      else becameUnknown++;
    }
    if (rows.length < 10)
      rows.push({
        kind,
        asset,
        eventIds,
        before: previous ? { rank: previous.rank, impactKnown: previous.issue.impactKnown } : null,
        after: { rank, impactKnown },
      });
  }
  const limit = rows.length + 10;
  for (const [key, { issue, rank }] of left) {
    const { impactKnown, kind, asset, eventIds } = issue;
    if (!impactKnown) unknownBefore++;
    if (rows.length < limit && !right.has(key))
      rows.push({ kind, asset, eventIds, before: { rank, impactKnown }, after: null });
  }
  return {
    ...(rows.length && { issueChanges: rows }),
    issueCounts: {
      beforeOnly: left.size - both,
      both,
      afterOnly: right.size - both,
      unknownBefore,
      unknownAfter,
      becameKnown,
      becameUnknown,
    },
  };
}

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
  paged = false,
) {
  const previous = verifyReport(before, expected?.before);
  const current = verifyReport(after, expected?.after);
  const correctionOutcomes = compareOutcomes(
    previous.payload,
    current.payload,
    paged ? 10 : Infinity,
  );
  // Keep the exact, offline-verifiable attachment format stable.
  const queueChanges = paged ? compareQueues(previous.payload, current.payload) : undefined;
  const keys = Object.keys(
    previous.provenance.inputs,
  ) as (keyof typeof previous.provenance.inputs)[];
  const oldLots = previous.payload['specificIdentifications'];
  const newLots = current.payload['specificIdentifications'];
  const oldCount = Array.isArray(oldLots) ? oldLots.length : 0;
  const newCount = Array.isArray(newLots) ? newLots.length : 0;
  let unchanged = true;
  // Check the full comparison before pagination, including changes to record references.
  if (previous.provenance.outputHash !== current.provenance.outputHash)
    compareValues(previous.payload, current.payload, '', (change) => {
      if (
        change.path === '/specificIdentifications' ||
        change.path.startsWith('/specificIdentifications/')
      )
        unchanged = false;
      emit(change);
    });
  return {
    before: previous.provenance.reportId,
    after: current.provenance.reportId,
    periods: { before: period(previous.payload), after: period(current.payload) },
    ...queueChanges,
    ...(correctionOutcomes && { correctionOutcomes }),
    ...(oldCount || newCount
      ? { lotSelections: { before: oldCount, after: newCount, unchanged } }
      : {}),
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
    pageOffset !== null,
  );
  const end = (pageOffset ?? 0) + changes.length;
  return { ...result, changes, totalChanges, nextOffset: end < totalChanges ? end : null };
}

/** Recompute the full attachment, including unpaged correction outcomes. */
export function checkReportComparison(
  before: unknown,
  after: unknown,
  download: unknown,
  expected: { before: string; after: string },
) {
  const result = compareSavedReports(before, after, expected, null);
  if (!isDeepStrictEqual(download, result))
    throw new Error('The comparison does not match the complete changes for these reports.');
  return {
    before: result.before,
    after: result.after,
    totalChanges: result.totalChanges,
    changedInputCount: result.changedInputs.length,
    correctionOutcomeCount: result.correctionOutcomes?.rows.length ?? 0,
  };
}
