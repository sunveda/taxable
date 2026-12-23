import type { ReactNode } from 'react';
import type { Lot } from '../../lib/api-types';
import { asset, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';

export function LotReductions({
  lot,
  lang,
  currency,
  source,
  expanded = false,
}: {
  lot: Lot;
  lang: Lang;
  currency: string;
  source: (id: string) => ReactNode;
  expanded?: boolean;
}) {
  const uses = lot.yearEnd?.reductions;
  if (!uses?.length) return null;
  const tr = t(lang).report;
  function amounts(quantity: string, basis: string) {
    return (
      <span className="num">
        {qty(quantity)} {asset(lot.asset)} · {tr.costBasis} {qty(basis)} {currency}
      </span>
    );
  }
  return (
    <details className="lot-reductions" open={expanded}>
      <summary>
        {tr.reductions} ({uses.length})
      </summary>
      <div>
        {tr.lotStart} · {amounts(lot.quantity, lot.costBasis)}
      </div>
      <ol>
        {uses.map((use, index) => (
          <li key={index}>
            <time dateTime={use.timestamp}>{use.timestamp}</time>
            <div>
              <b>{tr.lotActions[use.kind]}</b> · {amounts(use.quantity, use.costBasis)}
            </div>
            <div>
              {tr.lotRemaining} · {amounts(use.remainingQuantity, use.remainingCostBasis)}
            </div>
            {use.eventId !== null ? source(use.eventId) : tr.noLinkedEvent}
          </li>
        ))}
      </ol>
    </details>
  );
}
