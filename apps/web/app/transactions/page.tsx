import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ledgerEventKinds } from '@svdt/domain';
import type { AssetAmount, EventRow } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { asset, dateTime, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { getSession } from '../../lib/session';

export const metadata: Metadata = { title: 'Transactions' };

const PAGE = 100;

export default async function Transactions({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  const tr = t(session.lang).tx;
  const params = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const eventId = first(params.eventId);
  const cursor = first(params.cursor);
  const account = first(params.account);
  const selectedKind = first(params.kind);
  const kind = ledgerEventKinds.find((value) => value === selectedKind);
  if (selectedKind && !kind) notFound();
  const filters = { ...(account && { account }), ...(kind && { kind }) };
  const filtered = !!(account || kind);
  const downloadUrl = (format: 'json' | 'csv') =>
    '/transactions/export?' + new URLSearchParams({ format, ...filters });
  const listQuery = { ...filters, ...(cursor && { cursor }) };
  const page = await getBackend().listEvents(session.userId, {
    limit: PAGE,
    ...filters,
    ...(eventId ? { eventId } : cursor ? { cursor } : {}),
  });
  const tz = session.jurisdiction === 'jp' ? 'Asia/Tokyo' : 'America/New_York';

  return (
    <>
      <div className="page-head">
        <h1>{tr.title}</h1>
        <nav className="row" aria-label={filtered ? tr.exportMatching : tr.exportAll}>
          <a className="button secondary" href={downloadUrl('json')} download>
            {filtered ? tr.matchingJson : tr.downloadJson}
          </a>
          <a className="button secondary" href={downloadUrl('csv')} download>
            {filtered ? tr.matchingCsv : tr.downloadCsv}
          </a>
          {!filtered && (
            <a href="/schemas/ledger-export-v1.schema.json" download>
              {tr.schema}
            </a>
          )}
        </nav>
        {eventId ? (
          <Link href={{ pathname: '/transactions', query: listQuery }}>
            {account || kind ? tr.backToResults : tr.all}
          </Link>
        ) : null}
      </div>
      {!eventId && (
        <form
          key={JSON.stringify(filters)}
          action="/transactions"
          method="get"
          className="card row"
        >
          <label>
            {tr.account}
            <input name="account" defaultValue={account} />
          </label>
          <label>
            {tr.type}
            <select name="kind" defaultValue={kind ?? ''}>
              <option value="">{tr.allKinds}</option>
              {ledgerEventKinds.map((value) => (
                <option value={value} key={value}>
                  {value === 'trade' ? tr.trade : tr.kinds[value]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="button">
            {tr.filter}
          </button>
          {(account || kind) && <Link href="/transactions">{tr.clearFilters}</Link>}
        </form>
      )}
      <section className="card">
        {page.data.length === 0 ? (
          <p className="empty">
            {eventId ? tr.missing : account || kind ? tr.noMatches : tr.empty}
          </p>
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
                    <td>
                      {!eventId && !account ? (
                        <Link
                          href={{
                            pathname: '/transactions',
                            query: { ...filters, account: r.accountName },
                          }}
                          prefetch={false}
                        >
                          {r.accountName}
                        </Link>
                      ) : (
                        r.accountName
                      )}
                    </td>
                    <td>
                      <span className="badge">{kindLabel(r, session.lang)}</span>
                    </td>
                    <td>{describe(r, session.lang)}</td>
                    <td>
                      {r.filename && <div>{r.filename}</div>}
                      {r.event.sourceRef && (
                        <div className="small">{sourceLabel(r.event.sourceRef, session.lang)}</div>
                      )}
                      {eventId ? (
                        <code>{r.id}</code>
                      ) : (
                        <Link
                          href={{
                            pathname: '/transactions',
                            query: { ...listQuery, eventId: r.id },
                          }}
                          prefetch={false}
                        >
                          <code>{r.id}</code>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!eventId && page.nextCursor ? (
          <p style={{ marginTop: 16 }}>
            <Link
              href={{ pathname: '/transactions', query: { ...filters, cursor: page.nextCursor } }}
              className="button secondary"
            >
              {tr.more}
            </Link>
          </p>
        ) : null}
      </section>
      {eventId && page.data[0] && <OriginalRows row={page.data[0]} lang={session.lang} />}
    </>
  );
}

function OriginalRows({ row, lang }: { row: EventRow; lang: Lang }) {
  const tr = t(lang).tx;
  const source = row.sourceRows;
  const width =
    source?.rows.reduce((n, record) => Math.max(n, record.fields.length), source.header.length) ??
    0;
  return (
    <section className="card">
      <h2>{tr.originalRows}</h2>
      {source ? (
        <div className="table-wrap">
          <table>
            {row.filename && <caption>{row.filename}</caption>}
            <thead>
              <tr>
                <th scope="col">{tr.csvLine}</th>
                {Array.from({ length: width }, (_, i) => (
                  <th key={i} scope="col">
                    {source.header[i] || tr.csvColumn(i + 1)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {source.rows.map((record) => (
                <tr key={record.line}>
                  <th scope="row">{record.line}</th>
                  {record.fields.map((field, i) => (
                    <td key={i} style={{ whiteSpace: 'pre-wrap' }}>
                      {field}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">{tr.sourceUnavailable}</p>
      )}
    </section>
  );
}

function sourceLabel(ref: string, lang: Lang): string {
  const lines = /^lines? (\d+(?:,\s*\d+)*)$/.exec(ref);
  return lines ? t(lang).tx.sourceLines(lines[1]!.split(/,\s*/).join(', ')) : ref;
}

function kindLabel(r: EventRow, lang: Lang): string {
  const k = t(lang).tx.kinds;
  const e = r.event;
  if (e.kind === 'trade') {
    if (e.sent.asset.startsWith('fiat:')) return k.buy;
    if (e.received.asset.startsWith('fiat:')) return k.sell;
    return k.swap;
  }
  return k[e.kind];
}

const amt = (a: AssetAmount) => `${qty(a.quantity)} ${asset(a.asset)}`;

function describe(r: EventRow, lang: Lang): string {
  const tr = t(lang).tx;
  const e = r.event;
  const fee = 'fee' in e && e.fee && e.kind !== 'fee' ? ` (${tr.fee} ${amt(e.fee)})` : '';
  switch (e.kind) {
    case 'trade':
      return `${amt(e.sent)} → ${amt(e.received)}${fee}`;
    case 'transfer':
      return `${qty(e.quantity)} ${asset(e.asset)}: ${e.fromAccountId} → ${e.toAccountId}${fee}`;
    case 'income':
      return `+${amt(e.received)}`;
    case 'fee':
      return `−${amt(e.fee)}`;
    case 'external_deposit':
      return `+${amt(e.received)}`;
    case 'external_withdrawal':
      return `−${amt(e.sent)}`;
  }
}
