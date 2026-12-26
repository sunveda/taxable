import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError, snapshotIdPattern } from '../../../lib/api-types';
import { getSession } from '../../../lib/session';
import { getBackend } from '../../../lib/backend';
import { priceCopy, type PriceSnapshot } from '../../../lib/price-snapshots';
import { SelectPrices } from '../forms';

export default async function PricesDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  if (!snapshotIdPattern.test(id)) notFound();
  const session = await getSession();
  const tr = priceCopy(session.lang);
  const backend = getBackend();
  let snapshot: PriceSnapshot;
  try {
    snapshot = await backend.getPrices(session.userId, id);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    return <p role="alert">{tr.unavailable}</p>;
  }
  const page = Number((await searchParams).page ?? 1);
  const size = 100;
  if (!Number.isSafeInteger(page) || page < 1 || (page - 1) * size >= snapshot.quotes.length)
    notFound();
  const active = session.priceId === id;
  return (
    <>
      <Link href="/price-snapshots">{tr.title}</Link>
      <h1>
        {tr.quotes} · {snapshot.quoteCount}
      </h1>
      <p>
        <code>{id}</code>
      </p>
      <p>
        <a href={'/price-snapshots/' + id + '/download'} download>
          {tr.download}
        </a>
      </p>
      {backend.mode === 'api' && !backend.readOnly && (
        <p>
          <Link
            className="button secondary receipt-download"
            prefetch={false}
            href={'/price-snapshots/' + id + '/preview?mode=' + (active ? 'clear' : 'apply')}
          >
            {active ? tr.previewClear : tr.previewApply}
          </Link>
        </p>
      )}
      <section className="card table-wrap">
        <table>
          <thead>
            <tr>
              {[tr.asset, tr.currency, tr.time, tr.price, tr.source].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {snapshot.quotes.slice((page - 1) * size, page * size).map((q, i) => (
              <tr key={i}>
                <td>{q.asset}</td>
                <td>{q.currency}</td>
                <td>{q.timestamp}</td>
                <td>{q.unitPrice}</td>
                <td>{q.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="row">
          {page > 1 && <Link href={'?page=' + (page - 1)}>{tr.prev}</Link>}
          {page * size < snapshot.quotes.length && (
            <Link href={'?page=' + (page + 1)}>{tr.next}</Link>
          )}
        </p>
      </section>
      <p>{tr.scope}</p>
      {active ? (
        <>
          <p>{tr.active}</p>
          <SelectPrices lang={session.lang} />
        </>
      ) : (
        <SelectPrices lang={session.lang} id={id} />
      )}
    </>
  );
}
