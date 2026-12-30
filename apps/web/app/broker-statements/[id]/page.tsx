import { CalculationInputLinks } from '../../calculation-input-links';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  matchesStatementId,
  statementFileStem,
  type Statement,
  type Reconciliation,
} from '../../../lib/broker-statements';
import { ApiError, snapshotIdPattern, type Calculation } from '../../../lib/api-types';
import { calculateForSession } from '../../../lib/calculation-inputs';
import { verifyStatementSource } from '../../../lib/verify-statement-source';
import { getBackend } from '../../../lib/backend';
import { t, type Lang } from '../../../lib/i18n';
import { date } from '../../../lib/format';
import { getSession } from '../../../lib/session';
import { DownloadReport } from '../../report/download-report';
import { brokerCopy } from '../copy';
import { indexTransferMatches, SourceLinks } from '../../source-links';
import {
  indexComparison,
  reviewLines,
  reviewSales,
  keepPage,
  SalesControls,
  ReviewControls,
  ReviewPager,
  ReviewCell,
  type ReviewQuery,
} from './statement-review';

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<ReviewQuery>;
}) {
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
  if (!matchesStatementId(statement, id) || !snapshotIdPattern.test(statement.sha256)) {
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
  const index =
    calc?.taxYear === statement.taxYear &&
    calc.reportingCurrency === 'USD' &&
    calc.rulePack.id === 'us' &&
    comparison?.statementId === statement.id &&
    (comparison.statementSha256 === undefined || comparison.statementSha256 === statement.sha256) &&
    comparison.accountName === statement.accountName
      ? indexComparison(statement, comparison)
      : null;
  const matched = index?.comparison;
  const query = await searchParams;
  const review = reviewLines(statement, index, query);
  const sales = reviewSales(matched?.unpairedDisposals ?? [], query);
  const keepSales = matched?.unpairedDisposals.length ? keepPage(sales, 'sales') : {};
  const transfers = indexTransferMatches(calc?.transferMatches ?? []);
  const disposals = new Map(calc?.disposals.map((d) => [d.id, d]));
  const demo = backend.mode === 'demo';
  const report = t(session.lang).report;
  function disposalLink(id: string) {
    const eventId = disposals.get(id)?.eventId;
    return (
      <>
        <code>{id}</code>
        {eventId && (
          <div>
            {tr.transaction} ·{' '}
            <SourceLinks id={eventId} match={transfers.byTransfer.get(eventId)} />
          </div>
        )}
      </>
    );
  }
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
          <Link
            prefetch={false}
            href={`/broker-statements/${encodeURIComponent(statement.id)}/compare`}
          >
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
          {matched.unpairedDisposals.length > 0 && (
            <p>
              <a href="#unpaired-sales">
                {tr.unpaired} ({matched.unpairedDisposals.length})
              </a>
            </p>
          )}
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
      <section className="card" id="statement-review">
        <h2>{tr.reviewRows}</h2>
        <ReviewControls
          lang={session.lang}
          pathname={downloadPath}
          index={index}
          keep={keepSales}
          review={review}
          total={statement.lines.length}
        />
        {review.rows.length > 0 && (
          <div className="table-wrap">
            <table aria-label={tr.reviewRows} className="broker-review-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  {[tr.line, tr.item, tr.broker, tr.ledger, tr.delta, tr.status].map((title) => (
                    <th scope="col" role="columnheader" key={title}>
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {review.rows.map((source) => {
                  const row = index?.byLine.get(source.sourceLine);
                  return (
                    <tr role="row" key={source.sourceLine} id={'broker-line-' + source.sourceLine}>
                      <th scope="row" role="rowheader">
                        <span className="broker-field" aria-hidden="true">
                          {tr.line}
                        </span>{' '}
                        {source.sourceLine}
                        {review.entries.length > 0 && (
                          <div>
                            <a href={'#worksheet-line-' + source.sourceLine}>
                              {tr.viewDraft} {source.sourceLine}
                            </a>
                          </div>
                        )}
                      </th>
                      <ReviewCell label={tr.item}>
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
                      </ReviewCell>
                      <ReviewCell label={tr.broker}>
                        {tr.proceeds} {source.proceeds}
                        <br />
                        {tr.basis} {source.costBasis ?? tr.missing}
                      </ReviewCell>
                      <ReviewCell label={tr.ledger}>
                        {tr.proceeds} {row?.engineProceeds ?? '—'}
                        <br />
                        {tr.basis} {row?.engineBasis ?? '—'}
                      </ReviewCell>
                      <ReviewCell label={tr.delta}>
                        {tr.proceeds} {row?.proceedsDifference ?? '—'}
                        <br />
                        {tr.basis} {row?.basisDifference ?? '—'}
                      </ReviewCell>
                      <ReviewCell label={tr.status}>
                        {row
                          ? row.statuses.map((status) => tr.statuses[status] ?? status).join(' · ')
                          : tr.missingRow}
                        {row && row.disposalIds.length > 0 && (
                          <details>
                            <summary>{tr.sales}</summary>
                            {row.disposalIds.map((d) => (
                              <div key={d}>{disposalLink(d)}</div>
                            ))}
                          </details>
                        )}
                      </ReviewCell>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {matched?.form8949Worksheet &&
        (matched.form8949Worksheet.status === 'unsupported_year' || review.entries.length > 0) && (
          <Worksheet
            worksheet={
              matched.form8949Worksheet.status === 'unsupported_year'
                ? matched.form8949Worksheet
                : { status: 'available', entries: review.entries }
            }
            lang={session.lang}
          />
        )}
      {review.pages > 1 && (
        <ReviewPager
          keep={keepSales}
          lang={session.lang}
          pathname={downloadPath}
          review={review}
          total={statement.lines.length}
        />
      )}
      {matched && (
        <section id="unpaired-sales" className="card report-download">
          <h2>{tr.unpaired}</h2>
          {matched.unpairedDisposals.length ? (
            <>
              <SalesControls
                lang={session.lang}
                pathname={downloadPath}
                review={sales}
                keep={keepPage(review, 'lines')}
                rows={matched.unpairedDisposals}
              />
              {sales.count > 0 && (
                <ul>
                  {sales.rows.map((row) => {
                    const d = disposals.get(row.disposalId);
                    return (
                      <li key={row.disposalId}>
                        {tr.statuses[row.status]} ·{' '}
                        {d && (
                          <>
                            {d.quantity} {d.asset} ·{' '}
                            {d.disposedAt && calc && (
                              <>
                                <time dateTime={d.disposedAt}>
                                  {date(d.disposedAt, session.lang, calc.timeZone)}
                                </time>{' '}
                                ·{' '}
                              </>
                            )}
                          </>
                        )}
                        {disposalLink(row.disposalId)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (
            <p>{report.none}</p>
          )}
        </section>
      )}
    </>
  );
}

// Keep one set of values and focusable controls across both layouts.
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
          <table aria-label={tr.worksheet} className="broker-review-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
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
                  <th scope="col" role="columnheader" key={title}>
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {worksheet.entries.map((row) => (
                <tr role="row" key={row.sourceLine} id={'worksheet-line-' + row.sourceLine}>
                  <th scope="row" role="rowheader">
                    <a href={'#broker-line-' + row.sourceLine}>
                      {tr.viewOriginal} {row.sourceLine}
                    </a>
                  </th>
                  <ReviewCell label={tr.status}>{tr.statuses[row.status]}</ReviewCell>
                  {row.status === 'needs_review' ? (
                    <ReviewCell label={tr.reason} span={8}>
                      {tr.statuses[row.reason]}
                    </ReviewCell>
                  ) : (
                    <>
                      <ReviewCell label={tr.box}>{row.columns.box}</ReviewCell>
                      <ReviewCell label={tr.description}>{row.columns.description}</ReviewCell>
                      <ReviewCell label={tr.acquired}>{row.columns.dateAcquired}</ReviewCell>
                      <ReviewCell label={tr.sold}>{row.columns.dateSold}</ReviewCell>
                      <ReviewCell label={tr.proceeds}>{row.columns.proceeds}</ReviewCell>
                      <ReviewCell label={tr.basis}>{row.columns.costBasis}</ReviewCell>
                      <ReviewCell label={tr.adjust}>
                        {row.columns.adjustmentCode} {row.columns.adjustment ?? '—'}
                      </ReviewCell>
                      <ReviewCell label={tr.gain}>{row.columns.gain}</ReviewCell>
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
