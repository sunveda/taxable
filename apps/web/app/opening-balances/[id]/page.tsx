import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError, snapshotIdPattern } from '../../../lib/api-types';
import { getBackend } from '../../../lib/backend';
import { getSession } from '../../../lib/session';
import { openingCopy, type OpeningBalance } from '../../../lib/opening-balances';
import { SelectOpening } from '../forms';

export default async function OpeningDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  if (!snapshotIdPattern.test(id)) notFound();
  const session = await getSession();
  const tr = openingCopy(session.lang);
  let balance: OpeningBalance;
  try {
    balance = await getBackend().getOpening(session.userId, id);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    return <p role="alert">{tr.unavailable}</p>;
  }
  const active = session.openingIds[balance.currency] === id;
  const rows = balance.positions.flatMap((p) =>
    p.lots.map((lot) => ({ accountId: p.accountId, asset: p.asset, asOf: p.asOf, ...lot })),
  );
  const size = 100;
  const page = Number((await searchParams).page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || (page - 1) * size >= rows.length) notFound();
  return (
    <>
      <Link href="/opening-balances">{tr.title}</Link>
      <h1>
        {tr.title} · {balance.currency}
      </h1>
      <p className="report-download">
        <code>{id}</code>
      </p>
      <p>
        <a download href={'/opening-balances/' + id + '/download'}>
          {tr.download}
        </a>
      </p>
      <p>
        {tr.positions} {balance.positionCount} · {tr.lots} {rows.length}
      </p>
      <section className="card">
        <h2>{tr.lots}</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  tr.account,
                  tr.asset,
                  tr.asOf,
                  tr.acquired,
                  tr.quantity,
                  tr.basis + ' (' + balance.currency + ')',
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice((page - 1) * size, page * size).map((lot, i) => (
                <tr key={i}>
                  <td>{lot.accountId}</td>
                  <td>{lot.asset}</td>
                  <td>{lot.asOf}</td>
                  <td>{lot.acquiredAt}</td>
                  <td>{lot.quantity}</td>
                  <td>{lot.costBasis}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="row">
          {page > 1 && <Link href={'?page=' + (page - 1)}>{tr.back}</Link>}
          {page * size < rows.length && <Link href={'?page=' + (page + 1)}>{tr.more}</Link>}
        </p>
      </section>
      <p>{tr.scope}</p>
      {active ? (
        <>
          <p>
            {tr.active} · {balance.currency}
          </p>
          <SelectOpening lang={session.lang} currency={balance.currency} />
        </>
      ) : (
        <SelectOpening lang={session.lang} currency={balance.currency} id={id} />
      )}
    </>
  );
}
