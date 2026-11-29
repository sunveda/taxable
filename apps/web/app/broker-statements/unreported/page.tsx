import { OpeningLink } from '../../opening-balances/link';
import Link from 'next/link';
import { getBackend } from '../../../lib/backend';
import { getSession } from '../../../lib/session';
import { brokerCopy } from '../copy';
import { calculateWorksheet } from './calculate';
import { worksheetCopy } from './copy';
import { Review } from './review';

export default async function UnreportedSales({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>;
}) {
  const session = await getSession();
  const params = await searchParams;
  const account = typeof params.account === 'string' ? params.account.trim() : '';
  const tr = worksheetCopy(session.lang);
  const broker = brokerCopy(session.lang);
  const live = getBackend().mode === 'api';
  const result =
    live && params.account !== undefined
      ? await calculateWorksheet(session, { accountName: account })
      : null;
  return (
    <>
      <Link href="/broker-statements">{broker.title}</Link>
      {live && session.openingIds.USD && (
        <OpeningLink lang={session.lang} id={session.openingIds.USD} />
      )}
      <h1>{broker.unreported}</h1>
      <p>{tr.intro}</p>
      {live ? (
        <form className="row" method="get">
          <label>
            {broker.account}
            <input name="account" defaultValue={account} required maxLength={64} />
          </label>
          <button>{tr.open}</button>
        </form>
      ) : (
        <p>{tr.demo}</p>
      )}
      {result &&
        ('report' in result ? (
          <Review
            key={account + ':' + result.report.provenance?.reportId}
            initial={result.report}
            lang={session.lang}
          />
        ) : (
          <p role="alert">{result.error}</p>
        ))}
    </>
  );
}
