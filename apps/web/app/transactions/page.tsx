import type { Metadata } from 'next';
import Link from 'next/link';
import { describeEvent, kindLabel } from '../../lib/event-display';
import { getBackend } from '../../lib/backend';
import { dateTime } from '../../lib/format';
import { t } from '../../lib/i18n';
import { getSession } from '../../lib/session';

export const metadata: Metadata = { title: 'Transactions' };

const PAGE = 100;

export default async function Transactions({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string }>;
}) {
  const session = await getSession();
  const tr = t(session.lang).tx;
  const { cursor } = await searchParams;
  const page = await getBackend().listEvents(session.userId, {
    limit: PAGE,
    ...(cursor ? { cursor } : {}),
  });
  const tz = session.jurisdiction === 'jp' ? 'Asia/Tokyo' : 'America/New_York';

  return (
    <>
      <div className="page-head">
        <h1>{tr.title}</h1>
      </div>
      <section className="card">
        {page.data.length === 0 ? (
          <p className="empty">{tr.empty}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr.date}</th>
                  <th>{tr.account}</th>
                  <th>{tr.type}</th>
                  <th>{tr.detail}</th>
                  <th>{tr.source}</th>
                </tr>
              </thead>
              <tbody>
                {page.data.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {dateTime(r.occurredAt, session.lang, tz)}
                    </td>
                    <td>{r.accountName}</td>
                    <td>
                      <span className="badge">{kindLabel(r.event, session.lang)}</span>
                    </td>
                    <td>{describeEvent(r.event, session.lang)}</td>
                    <td>
                      <code>{r.id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page.nextCursor ? (
          <p style={{ marginTop: 16 }}>
            <Link
              href={`/transactions?cursor=${encodeURIComponent(page.nextCursor)}`}
              className="button secondary"
            >
              {tr.more}
            </Link>
          </p>
        ) : null}
      </section>
    </>
  );
}
