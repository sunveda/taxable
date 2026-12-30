import { selectFigure, selectFormTotal } from '@svdt/tax-engine/figure-path';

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
  if (flag !== '1') return undefined;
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
  return {
    href: '/report/saved/' + id + (us ? '/ledger-print' : '/yen-print') + '#worksheet-' + path,
    query: { worksheet: '1' },
  };
}

// A large ledger can have thousands of amounts. Only fetch an explanation on demand.
export function WorksheetLink({
  id,
  path,
  children,
  label,
}: {
  id: string;
  path: string;
  children: string;
  label?: string;
}) {
  return (
    <>
      <a
        id={'worksheet-' + path}
        href={'/report/saved/' + id + '/figures?' + new URLSearchParams({ path, worksheet: '1' })}
        aria-label={label}
      >
        {children}
      </a>
      <span className="worksheet-paper">{children}</span>
    </>
  );
}
