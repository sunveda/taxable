import Link from 'next/link';
import { getSession } from '../../lib/session';
import { getBackend } from '../../lib/backend';
import { priceCopy } from '../../lib/price-snapshots';
import { QuoteForms, SelectPrices } from './forms';

export default async function Prices({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const session = await getSession();
  const tr = priceCopy(session.lang);
  const backend = getBackend();
  if (backend.mode === 'demo')
    return (
      <>
        <h1>{tr.title}</h1>
        <p>{tr.demo}</p>
      </>
    );
  const { cursor } = await searchParams;
  let page: Awaited<ReturnType<typeof backend.listPrices>> | undefined;
  try {
    page = await backend.listPrices(session.userId, cursor);
  } catch {
    /* Keep selection recovery available. */
  }
  return (
    <>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      <p>{tr.scope}</p>
      <section className="card">
        <h2>{tr.saved}</h2>
        {session.priceId && (
          <>
            <p>
              {tr.active} ·{' '}
              <Link href={'/price-snapshots/' + encodeURIComponent(session.priceId)}>
                <code>{session.priceId}</code>
              </Link>
            </p>
            <SelectPrices lang={session.lang} />
          </>
        )}
        {!page ? (
          <p role="alert">{tr.unavailable}</p>
        ) : page.data.length ? (
          <ul>
            {page.data.map((s) => (
              <li key={s.id}>
                <Link href={'/price-snapshots/' + s.id}>
                  {tr.quotes} {s.quoteCount} · <code>{s.id}</code>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p>{tr.none}</p>
        )}
        {page?.nextCursor && (
          <Link href={{ pathname: '/price-snapshots', query: { cursor: page.nextCursor } }}>
            {tr.next}
          </Link>
        )}
      </section>
      <QuoteForms lang={session.lang} currency={session.jurisdiction === 'us' ? 'USD' : 'JPY'} />
    </>
  );
}
