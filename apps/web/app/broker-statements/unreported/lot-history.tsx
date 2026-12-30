import { useState } from 'react';
import type { indexLotHistory } from '@svdt/tax-engine/lot-history';
import type { Calculation, Disposal, Lot } from '../../../lib/api-types';
import { date, qty } from '../../../lib/format';
import { t, type Lang } from '../../../lib/i18n';
import { SourceLinks } from '../../source-links';
import { worksheetCopy } from './copy';

type Props = {
  sale: Pick<Disposal, 'id' | 'lotId' | 'asset' | 'accountId' | 'basisShortfall'>;
  history: ReturnType<typeof indexLotHistory<Lot>>;
  transfers: ReadonlyMap<string, Calculation['transferMatches'][number]>;
  lang: Lang;
  timeZone: string;
};

// The worksheet can be for a different year than the dashboard. Follow this
// report's parent references only, and walk them only for expanded sales.
export function WorksheetHistory(props: Props) {
  const [expanded, setExpanded] = useState(false);
  const label = t(props.lang).report.lotHistory;
  return (
    <div className="small">
      <button
        type="button"
        className="secondary"
        aria-expanded={expanded}
        aria-label={label + ' · ' + props.sale.id}
        onClick={() => setExpanded((open) => !open)}
      >
        {label}
      </button>
      {expanded && <WorksheetTrail {...props} />}
    </div>
  );
}

export function WorksheetTrail({ sale, history, transfers, lang, timeZone }: Props) {
  const tr = t(lang).report;
  if (!sale.lotId) return <p>{sale.basisShortfall ? tr.shortfall : tr.noIndividualLot}</p>;
  const { trail, complete } = history(sale.lotId);
  const last = trail.at(-1);
  if (!last || last.accountId !== sale.accountId || trail.some((lot) => lot.asset !== sale.asset))
    return <p className="notice">{tr.incompleteLotHistory}</p>;
  return (
    <div style={{ overflowWrap: 'anywhere' }}>
      <p>
        <strong>{tr.lotTrail}</strong>
      </p>
      {sale.basisShortfall && <p className="notice">{tr.shortfall}</p>}
      {(!complete || trail[0]?.origin === 'transfer') && (
        <p className="notice">{tr.incompleteLotHistory}</p>
      )}
      <p>{worksheetCopy(lang).historyNote}</p>
      <ol>
        {trail.map((lot) => (
          <li key={lot.id}>
            <strong>
              {tr.origins[lot.origin] ?? lot.origin} · {lot.accountId}
            </strong>
            <div>
              <code>{lot.id}</code>
            </div>
            <div>
              {tr.acquiredAt} · {date(lot.acquiredAt, lang, timeZone)}
            </div>
            <div>
              {tr.originalLotQuantity} · {qty(lot.quantity)} {lot.asset}
            </div>
            <div>
              {tr.originalLotBasis} · {qty(lot.costBasis)} USD
            </div>
            {lot.eventId ? (
              <SourceLinks id={lot.eventId} match={transfers.get(lot.eventId)} newTab />
            ) : (
              tr.noLinkedEvent
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
