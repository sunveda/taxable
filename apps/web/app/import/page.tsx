import { csvImporters } from '@svdt/importers';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getBackend } from '../../lib/backend';
import { dateTime } from '../../lib/format';
import { t } from '../../lib/i18n';
import { getSession } from '../../lib/session';
import { BitcoinComparison } from './bitcoin-comparison';
import { BitcoinForm } from './bitcoin-form';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Import' };

export default async function ImportPage() {
  const session = await getSession();
  const tr = t(session.lang).importPage;
  const imports = await getBackend()
    .listImports(session.userId)
    .catch(() => null);
  // Formats for this country's users first.
  const formats = [...csvImporters]
    .sort(
      (a, b) =>
        Number(b.markets.includes(session.jurisdiction)) -
        Number(a.markets.includes(session.jurisdiction)),
    )
    .map((i) => ({ id: i.id, name: i.name, verified: i.format.status === 'verified' }));
  const tz = session.jurisdiction === 'jp' ? 'Asia/Tokyo' : 'America/New_York';

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{tr.title}</h1>
          <p className="muted">{tr.intro}</p>
        </div>
      </div>
      <section className="card">
        <ImportForm
          lang={session.lang}
          formats={formats}
          accounts={[...new Set(imports?.map((i) => i.accountName))]}
        />
      </section>
      <BitcoinForm lang={session.lang} />
      <BitcoinComparison lang={session.lang} />
      <section className="card">
        <h2 id="history">{tr.history}</h2>
        {imports === null ? (
          <p className="notice error">{tr.historyUnavailable}</p>
        ) : imports.length === 0 ? (
          <p className="empty">{tr.noHistory}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {imports.map((i) => (
                  <tr key={i.id}>
                    <td>{dateTime(i.createdAt, session.lang, tz)}</td>
                    <td>
                      <strong>{i.accountName}</strong>
                      <div className="small muted">{i.filename ?? '—'}</div>
                    </td>
                    <td>
                      <code>{i.importerId}</code>
                    </td>
                    <td className="num">
                      {tr.imported(i.stats.imported)}
                      <div className="small muted">
                        {i.upserted == null ? tr.outcomeUnknown : tr.ledgerSaved(i.upserted)}
                      </div>
                    </td>
                    <td className="num">
                      {i.conflictCount ? (
                        <Link
                          prefetch={false}
                          href={`/import/conflicts/${encodeURIComponent(i.id)}`}
                          className="badge warn"
                        >
                          {tr.conflicts(i.conflictCount)}
                        </Link>
                      ) : null}
                      {i.warningCount ? (
                        <Link
                          prefetch={false}
                          href={`/import/warnings/${encodeURIComponent(i.id)}`}
                          className="badge warn"
                        >
                          {tr.savedWarnings(i.warningCount)}
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
