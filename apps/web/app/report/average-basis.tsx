import type { Disposal } from '../../lib/api-types';
import { asset, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';

export function AverageBasisEvidence({
  d,
  currency,
  lang,
  through,
}: {
  d: Pick<Disposal, 'asset' | 'quantity' | 'costBasis' | 'averageBasis'>;
  currency: string;
  lang: Lang;
  through?: string;
}) {
  const average = d.averageBasis;
  if (!average) return null;
  const tr = t(lang).report;
  const unitsAndCost = (units: string, cost: string) =>
    `${qty(units)} ${asset(d.asset)} · ${qty(cost)} ${currency}`;
  return (
    <dl className="breakdown saved-amounts">
      {average.method === 'MOVING_AVERAGE' ? (
        <>
          <dt>{tr.poolBeforeSale}</dt>
          <dd>{unitsAndCost(average.poolQuantity, average.poolCost)}</dd>
        </>
      ) : (
        <>
          <dt>{tr.openingPool}</dt>
          <dd>{unitsAndCost(average.openingQuantity, average.openingCost)}</dd>
          <dt>{through ? tr.acquiredThrough(through) : tr.acquiredInYear}</dt>
          <dd>{unitsAndCost(average.acquiredQuantity, average.acquiredCost)}</dd>
          <dt>{through ? tr.previewUnitCost : tr.annualUnitCost}</dt>
          <dd>
            {qty(average.unitCost)} {currency} / {asset(d.asset)}
          </dd>
        </>
      )}
      <dt>{tr.allocatedBasis}</dt>
      <dd>{unitsAndCost(d.quantity, d.costBasis)}</dd>
    </dl>
  );
}
