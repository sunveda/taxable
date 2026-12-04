import Link from 'next/link';
import { getBackend } from '../../lib/backend';
import { getSession } from '../../lib/session';
import {
  sampleStatementId,
  statementAccount,
  validStatementYear,
} from '../../lib/broker-statements';
import { dateTime } from '../../lib/format';
import { brokerCopy } from './copy';
import { StatementUpload } from './upload';

export default async function Statements({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; year?: string; cursor?: string }>;
}) {
  const session = await getSession();
  const tr = brokerCopy(session.lang);
  const params = await searchParams;
  const account = typeof params.account === 'string' ? params.account.trim() : '';
  const year = params.year === undefined ? Math.max(2025, session.taxYear) : Number(params.year);
  const backend = getBackend();
  const demo = backend.mode === 'demo';
  let page: Awaited<ReturnType<typeof backend.listStatements>> | undefined;
  let error = '';
  if (!demo && (params.account !== undefined || params.year !== undefined)) {
    if (!statementAccount.test(account) || !validStatementYear(year)) error = tr.invalid;
    else {
      try {
        page = await backend.listStatements(session.userId, account, year, params.cursor);
      } catch {
        error = tr.unavailable;
      }
    }
  }
  return (
    <>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      {demo ? (
        <section className="card">
          <p>{tr.demo}</p>
          <Link href={'/broker-statements/' + sampleStatementId}>{tr.sample}</Link>
        </section>
      ) : (
        <>
          <p>
            <Link
              href={{
                pathname: '/broker-statements/unreported',
                query: statementAccount.test(account) ? { account } : {},
              }}
            >
              {tr.unreported}
            </Link>
          </p>
          <section className="card">
            <h2>{tr.upload}</h2>
            <p>{tr.format}</p>
            <details>
              <summary>{tr.guide}</summary>
              <p>{tr.instructions}</p>
            </details>
            <p className="row">
              <a
                download="broker-statement.csv"
                href="data:text/csv;charset=utf-8,kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,date_acquired,sale_transaction_id,basis_reported%0D%0A"
              >
                {tr.template}
              </a>
            </p>
            <StatementUpload
              key={JSON.stringify([account, year])}
              account={account}
              year={validStatementYear(year) ? year : Math.max(2025, session.taxYear)}
              lang={session.lang}
            />
          </section>
          <section className="card">
            <h2>{tr.saved}</h2>
            <form method="get" className="row">
              <label>
                {tr.account}
                <input name="account" defaultValue={account} required maxLength={64} />
              </label>
              <label>
                {tr.year}
                <input
                  name="year"
                  type="number"
                  min="2025"
                  max="9999"
                  defaultValue={validStatementYear(year) ? year : Math.max(2025, session.taxYear)}
                  required
                />
              </label>
              <button>{tr.find}</button>
            </form>
            {error && <p role="alert">{error}</p>}
            {page &&
              (!page.data.length ? (
                <p>{tr.empty}</p>
              ) : (
                <ul>
                  {page.data.map((row) => (
                    <li key={row.id}>
                      <Link href={'/broker-statements/' + encodeURIComponent(row.id)}>
                        {row.accountName} · {row.taxYear} ·{' '}
                        {dateTime(row.createdAt, session.lang, 'UTC')} UTC · {tr.rows}{' '}
                        {row.lineCount} · <code>{row.sha256.slice(0, 12)}</code>
                      </Link>
                    </li>
                  ))}
                </ul>
              ))}
            {page?.nextCursor && (
              <Link
                href={{
                  pathname: '/broker-statements',
                  query: { account, year, cursor: page.nextCursor },
                }}
              >
                {tr.more}
              </Link>
            )}
          </section>
        </>
      )}
    </>
  );
}
