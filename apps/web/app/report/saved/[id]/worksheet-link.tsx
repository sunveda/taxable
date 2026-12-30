import { selectFigure, selectFormTotal } from '@svdt/tax-engine/figure-path';
import { comparisonReturn, maxComparisonToken, reportedYenField } from '../comparison-return';

// A worksheet can be opened from a comparison of a different amount.
// Keep that return separate from direct comparisons of the input itself.
function yenReturn(id: string, flag: string) {
  if (!flag.startsWith('yen:') || flag.length > maxComparisonToken + 50) return;
  const end = flag.indexOf(':', 4);
  if (end < 0) return;
  const path = '/summary/reported/' + flag.slice(4, end);
  const comparison = flag.slice(end + 1);
  if (!reportedYenField(path) || !comparisonReturn(comparison, id, path)) return;
  return new URLSearchParams({ path, comparison });
}

// Derive every destination from a validated report ID and figure path.
// Never accept a caller-provided URL, fragment or row number.
export function worksheetReturn(id: string, path: string, flag: unknown, jurisdiction?: string) {
  const line = selectFigure(path);
  if (
    (flag === 'schedule' || flag === 'excluded') &&
    jurisdiction === 'us' &&
    line?.collection === 'disposals' &&
    line.field === 'gain'
  ) {
    return {
      href:
        '/report/saved/' +
        id +
        (flag === 'excluded' ? '/schedule-d-print?excludedSale=' : '/schedule-d-print?sale=') +
        line.index +
        '#schedule-sale-' +
        line.index,
      query: { worksheet: flag },
    };
  }
  if (typeof flag !== 'string') return undefined;
  const us =
    jurisdiction === 'us' &&
    (line?.collection === 'summary/form8949' ||
      selectFormTotal(path) ||
      path === '/summary/shortTerm/gain' ||
      path === '/summary/longTerm/gain');
  const jp =
    jurisdiction === 'jp' &&
    [
      '/summary/disposals/proceeds',
      '/summary/disposals/costBasis',
      '/summary/disposals/sellingCosts',
      '/summary/incomeTotal',
      '/summary/expenses',
    ].includes(path);
  if (!us && !jp) return undefined;
  const selection = jp ? yenReturn(id, flag) : undefined;
  if (flag !== '1' && !selection) return undefined;
  const route = us ? '/ledger-print' : '/yen-print';
  return {
    href: '/report/saved/' + id + route + (selection ? '?' + selection : '') + '#worksheet-' + path,
    query: { worksheet: flag },
  };
}

// A large ledger can have thousands of amounts. Only fetch an explanation on demand.
export function WorksheetLink({
  id,
  path,
  children,
  label,
  worksheet = '1',
}: {
  id: string;
  path: string;
  children: string;
  label?: string;
  worksheet?: string;
}) {
  return (
    <>
      <a
        id={'worksheet-' + path}
        href={'/report/saved/' + id + '/figures?' + new URLSearchParams({ path, worksheet })}
        aria-label={label}
      >
        {children}
      </a>
      <span className="worksheet-paper">{children}</span>
    </>
  );
}
