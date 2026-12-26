import Link from 'next/link';
import { openingCopy } from '../../../lib/opening-balances';
import { openingLotContext } from '../../../lib/opening-lot';
import { getSession } from '../../../lib/session';
import { SnapshotForm } from '../../snapshot-form';
import { saveOpeningLot } from '../actions';

type Query = { report?: string | string[]; rank?: string | string[] };

export default async function OpeningLot({ searchParams }: { searchParams: Promise<Query> }) {
  const { report, rank } = await searchParams;
  const { lang } = await getSession();
  const tr = openingCopy(lang);
  const context = await openingLotContext(report, rank).catch(() => null);
  const back = <Link href="/fixes">{tr.backToIssues}</Link>;
  if (!context)
    return (
      <>
        {back}
        <p role="alert">{tr.stale}</p>
      </>
    );
  const { target, issue, currency, existing, base, positions, taxYear } = context;
  const count = positions.reduce((n, p) => n + p.lots.length, 0);
  return (
    <div className="opening-lot">
      {back}
      <h1>{tr.addFromWarning}</h1>
      <p>{tr.checkHistory}</p>
      <section className="card">
        <h2>
          <bdi>{target.accountId}</bdi> · <bdi>{target.asset}</bdi>
        </h2>
        <p>
          {tr.gap(taxYear)}{' '}
          <strong>
            {issue.params['shortfall']} <bdi>{target.asset}</bdi>
          </strong>
        </p>
        <Link
          prefetch={false}
          href={{
            pathname: '/transactions',
            query: { wallet: target.accountId, asset: target.asset },
          }}
        >
          {tr.history}
        </Link>
        {base ? (
          <>
            <p>{tr.retained(count)}</p>
            <Link href={'/opening-balances/' + base}>
              <code>{base}</code>
            </Link>
          </>
        ) : (
          <p>{tr.first}</p>
        )}
      </section>
      <section className="card">
        <h2>
          {tr.lotDetails} · {currency}
        </h2>
        <p className="muted">{tr.dates}</p>
        <SnapshotForm label={tr.save} failureMessage={tr.unavailable} submitAction={saveOpeningLot}>
          <input type="hidden" name="report" value={context.report} />
          <input type="hidden" name="rank" value={context.rank} />
          {existing ? (
            <div>
              {tr.asOf} · <time dateTime={existing.asOf}>{existing.asOf}</time>
              <p>{tr.already(existing.lots.length)}</p>
            </div>
          ) : (
            <label>
              {tr.asOf}
              <input name="asOf" required placeholder="YYYY-MM-DDThh:mm:ssZ" />
            </label>
          )}
          <label>
            {tr.acquired}
            <input name="acquired" required placeholder="YYYY-MM-DDThh:mm:ssZ" />
          </label>
          <label>
            <span>
              {tr.quantity} · <bdi>{target.asset}</bdi>
            </span>
            <input name="quantity" inputMode="decimal" maxLength={128} required />
          </label>
          <label>
            {tr.basis} · {currency}
            <input name="basis" inputMode="decimal" maxLength={128} required />
          </label>
          <p>{tr.reviewFirst}</p>
        </SnapshotForm>
      </section>
    </div>
  );
}
