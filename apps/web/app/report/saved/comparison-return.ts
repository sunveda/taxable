import { snapshotIdPattern } from '../../../lib/api-types';

type Side = 'before' | 'after';
type Origin = Side | 'preview' | 'replay';

export function amountAnchor(side: Side, path: string) {
  return 'changed-' + side + '-' + path;
}

export function comparisonToken(origin: Origin, other: string, offset: string, rounded: boolean) {
  return [origin, other, offset].join(':') + (rounded ? ':rounded' : '');
}

// Navigation only. The destination checks report access and preview freshness again.
// The figure page supplies its own verified report ID and amount or parent total path.
export function comparisonReturn(token: unknown, id: string, path: string) {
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
  const query = { comparison: token };
  if (origin === 'preview' || origin === 'replay') {
    const params = new URLSearchParams({ after: other, offset });
    if (origin === 'replay') params.set('lots', 'saved');
    return {
      query,
      href: '/report/saved/' + id + '/preview?' + params + '#' + amountAnchor('before', target),
    };
  }
  if (origin !== 'before' && origin !== 'after') return;
  const params = new URLSearchParams({
    before: origin === 'before' ? id : other,
    after: origin === 'after' ? id : other,
    offset,
  });
  return { query, href: '/report/saved/compare?' + params + '#' + amountAnchor(origin, target) };
}
