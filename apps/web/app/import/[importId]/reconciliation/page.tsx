import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { dateTime } from '../../../../lib/format';
import { t } from '../../../../lib/i18n';
import { getSession } from '../../../../lib/session';

const PAGE_SIZE = 50;

export default async function ReceiptPage(props: PageProps<'/import/[importId]/reconciliation'>) {
  const { importId } = await props.params;
  const { page = '1' } = await props.searchParams;
  if (typeof page !== 'string' || !/^[1-9]\d{0,7}$/.test(page)) notFound();
  const pageNumber = Number(page);
  const offset = (pageNumber - 1) * PAGE_SIZE;
  if (offset > 1_000_000_000) notFound();

  const session = await getSession();
  const tr = t(session.lang).krakenReceipt;
  const receipt = await getBackend()
    .getKrakenReceipt(session.userId, importId, offset, PAGE_SIZE)
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
      throw error;
    });
  const total = receipt.counts.added + receipt.counts.corrected + receipt.counts.retired;
  if (offset > 0 && offset >= total) notFound();
  const zone =
    session.jurisdiction === 'jp' ? 'Asia/Tokyo' : (session.timeZone ?? 'America/New_York');
  const path = `/import/${encodeURIComponent(importId)}/reconciliation`;

  return (
    <>
      <a href={`/import#import-${receipt.importId}`}>{tr.back}</a>
      <div className="page-head">
        <div>
          <h1>{tr.title}</h1>
          <p className="muted">{tr.description}</p>
        </div>
      </div>
      <section className="card">
        <h2>{receipt.account}</h2>
        <dl className="receipt-facts">
          {receipt.createdAt ? (
            <>
              <dt>{tr.appliedAt}</dt>
              <dd>
                <time dateTime={receipt.createdAt}>
                  {dateTime(receipt.createdAt, session.lang, zone)}
                </time>
              </dd>
            </>
          ) : null}
          <dt>{tr.reviewId}</dt>
          <dd>
            <code>{receipt.reviewId}</code>
          </dd>
          <dt>{tr.source}</dt>
          <dd>
            <code>{receipt.sha256}</code>
          </dd>
        </dl>
        <dl className="receipt-counts">
          {(['added', 'corrected', 'retired', 'unchanged'] as const).map((kind) => (
            <div key={kind}>
              <dt>{tr[kind]}</dt>
              <dd>{receipt.counts[kind]}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="card">
        <h2>{tr.changes}</h2>
        {total === 0 ? (
          <p>{tr.noChanges}</p>
        ) : (
          <>
            <p className="muted small">
              {tr.range(offset + 1, offset + receipt.changes.length, total)}
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{tr.change}</th>
                    <th>{tr.event}</th>
                    <th>{tr.previousSource}</th>
                  </tr>
                </thead>
                <tbody>
                  {receipt.changes.map((change) => (
                    <tr key={change.id}>
                      <td>{tr[change.kind]}</td>
                      <td>
                        <code>{change.id}</code>
                      </td>
                      <td>
                        {change.previousImportId ? (
                          <a href={`/import#import-${change.previousImportId}`}>
                            <code>{change.previousImportId}</code>
                          </a>
                        ) : (
                          tr.noPreviousSource
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {total > PAGE_SIZE ? (
              <nav className="row" aria-label={tr.changes}>
                {pageNumber > 1 ? (
                  <Link className="button secondary" href={`${path}?page=${pageNumber - 1}`}>
                    {tr.prev}
                  </Link>
                ) : null}
                {offset + PAGE_SIZE < total ? (
                  <Link className="button secondary" href={`${path}?page=${pageNumber + 1}`}>
                    {tr.next}
                  </Link>
                ) : null}
              </nav>
            ) : null}
          </>
        )}
      </section>
    </>
  );
}
