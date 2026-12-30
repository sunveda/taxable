import { hash } from 'node:crypto';
import { correctionLinks } from '../../../lib/correction-links';
import { type Calculation, snapshotIdPattern } from '../../../lib/api-types';

type Side = 'before' | 'after';
type Origin = Side | 'preview' | 'replay';

const yenFields = [
  'revenue',
  'necessaryExpenses',
  'miscellaneousIncome',
  'taxableMiscellaneousIncome',
] as const;
export type YenField = (typeof yenFields)[number];

export function reportedYenField(path: unknown) {
  return yenFields.find((field) => path === '/summary/reported/' + field);
}

export function amountAnchor(side: Side, path: string) {
  return 'changed-' + side + '-' + path;
}

export function comparisonToken(origin: Origin, other: string, offset: string, rounded: boolean) {
  return [origin, other, offset].join(':') + (rounded ? ':rounded' : '');
}

export function issueAnchor(side: Side, rank: number) {
  return 'issue-' + side + '-' + rank;
}

// Preserve the originally compared rank even if the reader browses other issues.
export function issueReturn(from: unknown, id: string, total: number) {
  if (typeof from !== 'string' || from.length > 111) return;
  const split = from.indexOf(':');
  if (split < 1) return;
  const rank = from.slice(0, split);
  if (!/^[1-9][0-9]{0,9}$/.test(rank) || Number(rank) > total) return;
  const back = comparisonReturn(from.slice(split + 1), id, { rank: Number(rank) });
  return back && { href: back.href, from };
}

type Correction = { id: string; eventId: string };

export function correctionAnchor(side: Side, entry: Correction) {
  return 'outcome-' + side + '-' + hash('sha256', JSON.stringify([entry.id, entry.eventId]));
}

// Follow only the selected history item or its verified undo pair. Keep the
// original comparison target when a reader moves between those two records.
export function correctionReturn(
  token: unknown,
  report: Calculation,
  selected: string,
  original: unknown,
) {
  if (typeof token !== 'string' || !selected || !report.provenance || !report.correctionHistory)
    return;
  const id = original === undefined ? selected : original;
  if (typeof id !== 'string' || !id) return;
  const history = report.correctionHistory;
  const entries = history.filter((row) => row.id === id);
  const outcomes = report.overrides.filter((row) => row.overrideId === id);
  const entry = entries[0];
  if (
    entries.length !== 1 ||
    !entry ||
    outcomes.length !== 1 ||
    outcomes[0]?.eventId !== entry.eventId
  )
    return;
  if (selected !== id) {
    const { originals } = correctionLinks(
      history,
      new Map(report.overrides.map((row) => [row.overrideId, row])),
    );
    if (originals.get(selected) !== id && originals.get(id) !== selected) return;
  }
  const back = comparisonReturn(token, report.provenance.reportId, entry);
  return back && { href: back.href, query: { outcome: token, compared: id } };
}

// Navigation only. The destination checks report access and preview freshness again.
// The figure page supplies its own verified report ID and amount or parent total path.
export function comparisonReturn(
  token: unknown,
  id: string,
  path: string | Correction | { rank: number },
) {
  if (typeof token !== 'string' || token.length > 100) return;
  const [origin, other, offset, rounded, extra] = token.split(':');
  if (
    !other ||
    !snapshotIdPattern.test(other) ||
    !offset ||
    !/^(0|[1-9][0-9]{0,9})$/.test(offset) ||
    extra !== undefined ||
    (rounded !== undefined && (rounded !== 'rounded' || path !== '/summary/ordinaryIncome'))
  )
    return;

  const target = rounded ? '/summary/reportedOrdinaryIncome' : path;
  function destination(base: string, params: URLSearchParams, side: Side) {
    if (typeof target !== 'string' && 'rank' in target) {
      params.set('issues', 'open');
      return base + '?' + params + '#' + issueAnchor(side, target.rank);
    }
    if (typeof target !== 'string') params.set('outcomes', 'open');
    const anchor =
      typeof target === 'string' ? amountAnchor(side, target) : correctionAnchor(side, target);
    return base + '?' + params + '#' + anchor;
  }
  const query = { comparison: token };
  if (origin === 'preview' || origin === 'replay') {
    const params = new URLSearchParams({ after: other, offset });
    if (origin === 'replay') params.set('lots', 'saved');
    return {
      query,
      href: destination('/report/saved/' + id + '/preview', params, 'before'),
    };
  }
  if (origin !== 'before' && origin !== 'after') return;
  const params = new URLSearchParams({
    before: origin === 'before' ? id : other,
    after: origin === 'after' ? id : other,
    offset,
  });
  return { query, href: destination('/report/saved/compare', params, origin) };
}
