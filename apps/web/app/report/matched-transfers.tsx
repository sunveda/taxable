import Link from 'next/link';
import type { Calculation } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import { canFilterFixes } from '../source-links';
import { TransferLeg, TransferFee } from '../transfer-evidence';
import { lineAnchor, lineCopy, type transactionTrace } from './transaction-lines';

type Matches = Calculation['transferMatches'];

export function transferWindow(
  matches: Matches,
  requestedPage: string | string[] | undefined,
  trace?: Pick<ReturnType<typeof transactionTrace>, 'eventId' | 'pair'>,
) {
  const pageSize = 25;
  const pages = Math.ceil(matches.length / pageSize);
  const pair = trace?.pair;
  const index = pair ? matches.indexOf(pair) : -1;
  const target = index < 0 ? undefined : Math.floor(index / pageSize) + 1;
  const page =
    typeof requestedPage === 'string' && /^[1-9]\d*$/.test(requestedPage)
      ? Math.min(Number(requestedPage), pages)
      : (target ?? 1);
  const start = (page - 1) * pageSize;
  function pageHref(n: number) {
    const query = new URLSearchParams({ transferPage: String(n) });
    if (trace) query.set('eventId', trace.eventId);
    return '/report?' + query;
  }
  const anchor = pair && target ? lineAnchor('transfer', pair.transferId) : undefined;
  const transferHref =
    anchor && target ? (target === page ? '' : pageHref(target)) + '#' + anchor : undefined;
  return {
    total: matches.length,
    rows: matches.slice(start, start + pageSize),
    page,
    pages,
    open: requestedPage !== undefined || !!target,
    pageHref: (n: number) => pageHref(n) + '#matched-transfers',
    transferHref,
    pair,
    anchor,
  };
}

export function MatchedTransfers({
  view,
  lang,
}: {
  view: ReturnType<typeof transferWindow>;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const labels = lineCopy[lang];
  const { rows, page, pages, pageHref, transferHref } = view;
  return (
    <section id="matched-transfers" className="card">
      <details open={view.open}>
        <summary>
          {tr.matchedTransfers} ({view.total})
        </summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.withdrawal}</th>
                <th>{tr.deposit}</th>
                <th>{tr.inferredFee}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((match, index) => (
                <tr
                  key={index}
                  id={match === view.pair ? view.anchor : undefined}
                  tabIndex={match === view.pair ? -1 : undefined}
                >
                  <td>
                    <TransferLeg match={match} leg="withdrawal" />
                    {match === view.pair && (
                      <div>
                        <a href="#transaction-lines">{labels.back}</a>
                      </div>
                    )}
                  </td>
                  <td>
                    <TransferLeg match={match} leg="deposit" />
                  </td>
                  <td>
                    <TransferFee match={match} lang={lang} />
                    {canFilterFixes(match.withdrawalId) && (
                      <div>
                        <Link
                          href={{ pathname: '/fixes', query: { eventId: match.withdrawalId } }}
                          prefetch={false}
                        >
                          {t(lang).fixes.reviewPair}
                        </Link>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <nav aria-label={tr.matchedTransfers}>
            {transferHref && !transferHref.startsWith('#') && (
              <div>
                <a href={transferHref}>{labels.inspectPair}</a>
              </div>
            )}
            {page > 1 && (
              <Link href={pageHref(page - 1)} prefetch={false}>
                {tr.previousTransfers}
              </Link>
            )}{' '}
            <span>
              {page} / {pages}
            </span>{' '}
            {page < pages && (
              <Link href={pageHref(page + 1)} prefetch={false}>
                {tr.nextTransfers}
              </Link>
            )}
          </nav>
        )}
      </details>
    </section>
  );
}
