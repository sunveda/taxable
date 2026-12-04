import { CalculationInputLinks } from '../../calculation-input-links';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  matchesStatementSnapshot,
  statementFileStem,
  type Statement,
  type Reconciliation,
} from '../../../lib/broker-statements';
import { ApiError, snapshotIdPattern, type Calculation } from '../../../lib/api-types';
import { calculateForSession } from '../../../lib/calculation-inputs';
import { verifyStatementSource } from '../../../lib/verify-statement-source';
import { getBackend } from '../../../lib/backend';
import { t, type Lang } from '../../../lib/i18n';
import { getSession } from '../../../lib/session';
import { DownloadReport } from '../../report/download-report';
import { brokerCopy } from '../copy';

export default async function StatementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const tr = brokerCopy(session.lang);
  const backend = getBackend();
  let statement: Statement;
  try {
    statement = await backend.getStatement(session.userId, id);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) notFound();
    return (
      <p role="alert" className="notice error">
        {tr.unavailable}
      </p>
    );
  }
  if (!matchesStatementSnapshot(statement, id) || !snapshotIdPattern.test(statement.sha256)) {
    return (
      <p role="alert" className="notice error">
        {tr.unavailable}
      </p>
    );
  }
  const downloadPath = '/broker-statements/' + encodeURIComponent(statement.id);
  const checksum = '?sha256=' + statement.sha256;
  try {
    await verifyStatementSource(backend, session.userId, statement);
  } catch {
    return (
      <>
        <p role="alert" className="notice error">
          {tr.rowsUnavailable}
        </p>
        <a href={downloadPath + '/source' + checksum} download>
          {tr.downloadSource}
        </a>
      </>
    );
  }
  const method = session.jurisdiction === 'us' ? session.method : 'FIFO';
  let calc: Calculation | null = null;
  try {
    calc = await calculateForSession(backend, session, {
      jurisdiction: 'us',
      taxYear: statement.taxYear,
      methods: { default: method },
      ...(session.jurisdiction === 'us' && session.timeZone ? { timeZone: session.timeZone } : {}),
      brokerStatementId: statement.id,
    });
  } catch {
    /* Saved source lines are still readable during a calculation outage. */
  }
  const comparison = calc?.reconciliation;
  const matched =
    calc?.taxYear === statement.taxYear &&
    calc.reportingCurrency === 'USD' &&
    calc.rulePack.id === 'us' &&
    comparison?.statementId === statement.id &&
    (comparison.statementSha256 === undefined || comparison.statementSha256 === statement.sha256) &&
    comparison.accountName === statement.accountName
      ? comparison
      : null;
  const byLine = new Map(matched?.lines.map((row) => [row.sourceLine, row]));
  const disposals = new Map(calc?.disposals.map((d) => [d.id, d]));
  const demo = backend.mode === 'demo';
  const report = t(session.lang).report;
  const filename = statementFileStem(statement.id, demo);
  return (
    <>
      <Link
        href={{
          pathname: '/broker-statements',
          query: { account: statement.accountName, year: statement.taxYear },
        }}
      >
        {tr.saved}
      </Link>
      {!demo && (
        <p>
          <Link href={`/broker-statements/${encodeURIComponent(statement.id)}/compare`}>
            {tr.compareVersions}
          </Link>
        </p>
      )}
      {!demo && statement.taxYear === 2025 && (
        <p>
          <Link
            href={{
              pathname: '/broker-statements/unreported',
              query: { account: statement.accountName },
            }}
          >
            {tr.unreported}
          </Link>
        </p>
      )}
      {!demo && <CalculationInputLinks session={session} currency="USD" selectedOnly />}
      <h1>{tr.comparison}</h1>
      <p>
        {statement.accountName} · {statement.taxYear} · {tr.rows} {statement.lineCount}
      </p>
      <p className="small report-download">
        {tr.snapshotId} <code>{statement.id}</code>
        <br />
        SHA-256 <code>{statement.sha256}</code>
        <br />
        <a href={downloadPath + '/source' + checksum} download>
          {tr.downloadSource}
        </a>
      </p>
      <details className="report-download">
        <summary>{tr.verifyStatement}</summary>
        <p>
          <a href={downloadPath + '/snapshot' + checksum} download>
            {tr.downloadSnapshot}
          </a>
        </p>
        <p>{tr.verifyFiles}</p>
        <pre className="verification-commands">
          <code>
            {[
              'files="$HOME/Downloads"',
              `pnpm --filter @svdt/api --silent report check-broker-statement "$files/${filename}.json" "$files/${filename}.csv" ${statement.id} ${statement.sha256}`,
            ].join('\n')}
          </code>
        </pre>
      </details>
      {demo && <p className="notice">{tr.demo}</p>}
      {matched && calc ? (
        <section className="card report-download">
          <p>
            {calc.timeZone} · {method} · {tr.tolerance} {matched.toleranceUsd} ·{' '}
            <Link href="/settings">{tr.settings}</Link>
          </p>
          <DownloadReport
            json={JSON.stringify(calc)}
            filename={`svdt-${demo ? 'demo-' : ''}us-${statement.taxYear}-${calc.provenance?.reportId ?? statement.id}.json`}
            demo={demo}
            label={report.download}
            packageLabel={report.accountantPackage}
            packageError={report.packageError}
            statement={statement}
          />
        </section>
      ) : (
        <p role="alert" className="notice error">
          {tr.failed}
        </p>
      )}
      <section className="card">
        <h2>{tr.rows}</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[tr.line, tr.item, tr.broker, tr.ledger, tr.delta, tr.status].map((title) => (
                  <th key={title}>{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {statement.lines.map((source) => {
                const row = byLine.get(source.sourceLine);
                return (
                  <tr key={source.sourceLine}>
                    <td>{source.sourceLine}</td>
                    <td>
                      {tr.statuses[source.kind]} · {source.quantity} {source.asset}
                      <br />
                      {source.dateSold ?? '—'}
                      <details>
                        <summary>{tr.source}</summary>
                        <div>
                          {tr.acquired} {source.dateAcquired ?? tr.missing}
                        </div>
                        <div>
                          {tr.coverage} {source.coverage}
                        </div>
                        <div>
                          {tr.basisReported}{' '}
                          {source.basisReported == null
                            ? tr.missing
                            : source.basisReported
                              ? tr.yes
                              : tr.no}
                        </div>
                      </details>
                      {source.saleTransactionId && (
                        <>
                          <br />
                          <code>{source.saleTransactionId}</code>
                        </>
                      )}
                    </td>
                    <td>
                      {tr.proceeds} {source.proceeds}
                      <br />
                      {tr.basis} {source.costBasis ?? tr.missing}
                    </td>
                    <td>
                      {tr.proceeds} {row?.engineProceeds ?? '—'}
                      <br />
                      {tr.basis} {row?.engineBasis ?? '—'}
                    </td>
                    <td>
                      {tr.proceeds} {row?.proceedsDifference ?? '—'}
                      <br />
                      {tr.basis} {row?.basisDifference ?? '—'}
                    </td>
                    <td>
                      {row
                        ? row.statuses.map((status) => tr.statuses[status] ?? status).join(' · ')
                        : tr.missingRow}
                      {row && row.disposalIds.length > 0 && (
                        <details>
                          <summary>{tr.sales}</summary>
                          {row.disposalIds.map((d) => (
                            <div key={d}>
                              <code>{d}</code>
                            </div>
                          ))}
                        </details>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {matched && (
        <>
          <section className="card report-download">
            <h2>{tr.unpaired}</h2>
            {matched.unpairedDisposals.length ? (
              <ul>
                {matched.unpairedDisposals.map((row) => {
                  const d = disposals.get(row.disposalId);
                  return (
                    <li key={row.disposalId}>
                      {tr.statuses[row.status]} · {d?.quantity} {d?.asset} ·{' '}
                      <code>{row.disposalId}</code>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>{report.none}</p>
            )}
          </section>
          {matched.form8949Worksheet && (
            <Worksheet worksheet={matched.form8949Worksheet} lang={session.lang} />
          )}
        </>
      )}
    </>
  );
}

function Worksheet({
  worksheet,
  lang,
}: {
  worksheet: NonNullable<Reconciliation['form8949Worksheet']>;
  lang: Lang;
}) {
  const tr = brokerCopy(lang);
  return (
    <section className="card">
      <h2>{tr.worksheet}</h2>
      {worksheet.status === 'unsupported_year' ? (
        <p>{tr.outOfYear}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[
                  tr.line,
                  tr.status,
                  tr.box,
                  tr.description,
                  tr.acquired,
                  tr.sold,
                  tr.proceeds,
                  tr.basis,
                  tr.adjust,
                  tr.gain,
                ].map((title) => (
                  <th key={title}>{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {worksheet.entries.map((row) => (
                <tr key={row.sourceLine}>
                  <td>{row.sourceLine}</td>
                  <td>{tr.statuses[row.status]}</td>
                  {row.status === 'needs_review' ? (
                    <td colSpan={8}>{tr.statuses[row.reason]}</td>
                  ) : (
                    <>
                      <td>{row.columns.box}</td>
                      <td>{row.columns.description}</td>
                      <td>{row.columns.dateAcquired}</td>
                      <td>{row.columns.dateSold}</td>
                      <td>{row.columns.proceeds}</td>
                      <td>{row.columns.costBasis}</td>
                      <td>
                        {row.columns.adjustmentCode} {row.columns.adjustment ?? '—'}
                      </td>
                      <td>{row.columns.gain}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
