import Link from 'next/link';
import { getSession } from '../../lib/session';
import { getBackend } from '../../lib/backend';
import { openingCopy } from '../../lib/opening-balances';
import { NewDeclaration, SelectOpening } from './forms';

export default async function Openings({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const session = await getSession();
  const tr = openingCopy(session.lang);
  const backend = getBackend();
  if (backend.mode === 'demo')
    return (
      <>
        <h1>{tr.title}</h1>
        <p>{tr.demo}</p>
      </>
    );
  const { cursor } = await searchParams;
  let page: Awaited<ReturnType<typeof backend.listOpenings>> | undefined;
  try {
    page = await backend.listOpenings(session.userId, cursor);
  } catch {
    /* Preserve creation and selection recovery during a listing outage. */
  }
  return (
    <>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      <p>{tr.scope}</p>
      <section className="card">
        <h2>{tr.saved}</h2>
        {(['USD', 'JPY'] as const).map((cur) => {
          const id = session.openingIds[cur];
          return (
            id && (
              <div key={cur}>
                <p>
                  {tr.active} · {cur} ·{' '}
                  <Link href={'/opening-balances/' + encodeURIComponent(id)}>
                    <code>{id}</code>
                  </Link>
                </p>
                <SelectOpening lang={session.lang} currency={cur} />
              </div>
            )
          );
        })}
        {page ? (
          page.data.length ? (
            <ul>
              {page.data.map((row) => (
                <li className="report-download" key={row.id}>
                  <Link href={'/opening-balances/' + row.id}>
                    {row.currency} · {tr.positions} {row.positionCount} · <code>{row.id}</code>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>{tr.none}</p>
          )
        ) : (
          <p role="alert">{tr.unavailable}</p>
        )}
        {page?.nextCursor && (
          <Link href={{ pathname: '/opening-balances', query: { cursor: page.nextCursor } }}>
            {tr.more}
          </Link>
        )}
      </section>
      <NewDeclaration
        lang={session.lang}
        currency={session.jurisdiction === 'us' ? 'USD' : 'JPY'}
      />
    </>
  );
}
