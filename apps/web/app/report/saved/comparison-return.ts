import { hash } from 'node:crypto';
import { correctionLinks } from '../../../lib/correction-links';
import {
  type Calculation,
  type SavedReportFilters,
  snapshotIdPattern,
} from '../../../lib/api-types';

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

export function savedReportFilters(
  jurisdiction: unknown,
  taxYear: unknown,
  order: unknown,
): SavedReportFilters | null {
  if (
    jurisdiction !== undefined &&
    jurisdiction !== '' &&
    jurisdiction !== 'us' &&
    jurisdiction !== 'jp'
  )
    return null;
  if (
    taxYear !== undefined &&
    taxYear !== '' &&
    (typeof taxYear !== 'string' || !/^(2009|20[1-9][0-9]|2100)$/.test(taxYear))
  )
    return null;
  if (order !== undefined && order !== '' && order !== 'oldest' && order !== 'newest') return null;
  return {
    ...(jurisdiction && { jurisdiction }),
    ...(taxYear && { taxYear: Number(taxYear) }),
    ...(order && { order }),
  };
}

// Keep the original two-part marker for unfiltered history and older links.
export function historyMarker(side: Side, page: string, filters: SavedReportFilters) {
  const suffix =
    filters.jurisdiction || filters.taxYear || filters.order
      ? '.' + (filters.jurisdiction ?? 'all') + '.' + (filters.taxYear ?? 'all')
      : '';
  return side + '.' + page + suffix + (filters.order ? '.' + filters.order : '');
}

export function historySelection(marker: unknown) {
  if (typeof marker !== 'string' || marker.length > maxHistoryMarker) return;
  const [side, page, country, year, order] = marker.split('.');
  if (
    (side !== 'before' && side !== 'after') ||
    !page ||
    (page !== 'first' && !snapshotIdPattern.test(page))
  )
    return;
  const filters = savedReportFilters(
    country === 'all' ? undefined : country,
    year === 'all' ? undefined : year,
    order,
  );
  if (!filters || historyMarker(side, page, filters) !== marker) return;
  return { side, page, filters, marker } as const;
}

const maxHistoryMarker = 'before.'.length + 64 + '.all.2025.newest'.length;
export const maxComparisonToken = 100 + 1 + maxHistoryMarker;

export function comparisonToken(
  origin: Origin,
  other: string,
  offset: string,
  rounded: boolean,
  history?: string,
) {
  const token = [origin, other, offset].join(':') + (rounded ? ':rounded' : '');
  return history && (origin === 'before' || origin === 'after') ? token + '~' + history : token;
}

export function issueAnchor(side: Side, rank: number) {
  return 'issue-' + side + '-' + rank;
}

// Preserve the originally compared rank even if the reader browses other issues.
export function issueReturn(from: unknown, id: string, total: number) {
  if (typeof from !== 'string' || from.length > maxComparisonToken + 11) return;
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
  if (typeof token !== 'string' || token.length > maxComparisonToken) return;
  const [baseToken, marker, more] = token.split('~');
  if (!baseToken || more !== undefined) return;
  const [origin, other, offset, rounded, extra] = baseToken.split(':');
  if (
    marker !== undefined &&
    ((origin !== 'before' && origin !== 'after') || !historySelection(marker))
  )
    return;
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
  if (marker) params.set('history', marker);
  return { query, href: destination('/report/saved/compare', params, origin) };
}
