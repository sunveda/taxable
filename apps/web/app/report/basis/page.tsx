import type { Metadata } from 'next';
import Link from 'next/link';
import { traceLotHistory } from '@svdt/tax-engine';
import { getCalculation } from '../../../lib/data';
import { asset, date, qty } from '../../../lib/format';
import { t } from '../../../lib/i18n';
import { basisKey } from '../basis-key';
import { RuleCitations } from '../rule-citations';
import { SourceLinks } from '../../source-links';

export const metadata: Metadata = { title: 'Cost basis history' };

export default async function BasisHistory({
  searchParams,
}: {
  searchParams: Promise<{ disposalId?: string | string[]; basis?: string | string[] }>;
}) {
  const { session, calc, error } = await getCalculation();
  const { disposalId, basis } = await searchParams;
  const tr = t(session.lang);
  const labels = tr.report;
  const disposal =
    typeof disposalId === 'string'
      ? calc?.disposals.find((row) => row.id === disposalId)
      : undefined;
  const back = <Link href="/report">{labels.backToReport}</Link>;
  if (!calc || !disposal || basis !== basisKey(calc, disposal))
    return (
      <>
        <h1>{labels.lotHistory}</h1>
        {back}
        <p className={error ? 'notice error' : 'empty'}>
          {error ?? (disposal ? labels.basisChanged : labels.disposalMissing)}
        </p>
      </>
    );

  const { trail, complete } = traceLotHistory(calc.lots, disposal.lotId);
  const matches = new Map(calc.transferMatches.map((match) => [match.transferId, match]));
  const symbol = asset(disposal.asset);
  const method = calc.methods[disposal.asset];
  return (
    <>
      <div className="page-head">
        <h1>{labels.lotHistory}</h1>
        {back}
      </div>
      <section className="card">
        <h2>{labels.title(calc.taxYear)}</h2>
        <dl className="breakdown">
          {method && (
            <>
              <dt>{tr.settings.method}</dt>
              <dd>{tr.method[method]}</dd>
            </>
          )}
          <dt>{labels.disposedAt}</dt>
          <dd>{date(disposal.disposedAt, session.lang, calc.timeZone)}</dd>
          <dt>{labels.account}</dt>
          <dd>{disposal.accountId}</dd>
          <dt>{labels.disposedQuantity}</dt>
          <dd>
            {qty(disposal.quantity)} {symbol}
          </dd>
          <dt>{labels.costBasis}</dt>
          <dd>
            {qty(disposal.costBasis)} {calc.reportingCurrency}
          </dd>
          <dt>{tr.tx.source}</dt>
          <dd>
            <SourceLinks id={disposal.eventId} match={matches.get(disposal.eventId)} />
          </dd>
        </dl>
      </section>
      <section className="card">
        <h2>{labels.lotTrail}</h2>
        {!complete && <p className="notice">{labels.incompleteLotHistory}</p>}
        {!disposal.lotId && <p className="empty">{labels.noIndividualLot}</p>}
        {trail.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{labels.lotOrigin}</th>
                  <th>{labels.account}</th>
                  <th>{labels.acquiredAt}</th>
                  <th className="num">{labels.originalLotQuantity}</th>
                  <th className="num">{labels.originalLotBasis}</th>
                  <th>{tr.tx.source}</th>
                </tr>
              </thead>
              <tbody>
                {trail.map((lot) => (
                  <tr key={lot.id}>
                    <td>{labels.origins[lot.origin] ?? lot.origin}</td>
                    <td>{lot.accountId}</td>
                    <td>{date(lot.acquiredAt, session.lang, calc.timeZone)}</td>
                    <td className="num">
                      {qty(lot.quantity)} {symbol}
                    </td>
                    <td className="num">
                      {qty(lot.costBasis)} {calc.reportingCurrency}
                    </td>
                    <td>
                      {lot.eventId ? (
                        <SourceLinks id={lot.eventId} match={matches.get(lot.eventId)} />
                      ) : (
                        labels.noLinkedEvent
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {disposal.ruleRefs.length > 0 && (
        <section className="card">
          <h2>{labels.rules}</h2>
          <p className="small muted">
            {calc.rulePack.id}@{calc.rulePack.version}
          </p>
          <ul>
            <RuleCitations pack={calc.rulePack} ids={disposal.ruleRefs} />
          </ul>
        </section>
      )}
    </>
  );
}
