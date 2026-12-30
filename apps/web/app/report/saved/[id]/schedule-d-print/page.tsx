import Link from 'next/link';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { verifiedPrintReport } from '../verified-print-report';
import { PrintButton } from '../ledger-print/print-button';
import { scheduleCopy } from './copy';
import { scheduleLine, scheduleReview } from './review';
import '../ledger-print/ledger.css';
import './schedule.css';

export default async function ScheduleD({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId, lang } = await getSession();
  const tr = t(lang).report;
  const copy = scheduleCopy(lang);
  const report = await verifiedPrintReport(userId, id);
  const review = report && scheduleReview(report);
  if (!report || !review)
    return (
      <>
        <h1>{copy.title}</h1>
        <p role="alert">{copy.unavailable}</p>
        <Link href="/report/saved">{tr.history}</Link>
      </>
    );
  const { reconciliation: statement, unreportedSalesWorksheet: account } = report;
  type Rows = typeof review.drafts | typeof review.confirmed;
  function groups(rows: Rows) {
    return !rows.length ? (
      <p>{copy.empty}</p>
    ) : (
      rows.map((row) => (
        <section className="schedule-row" key={row.box}>
          <h3>
            {copy.draft}
            {'status' in row && row.status === 'verify_basis_correction'
              ? ' · ' + copy.proposals
              : ''}{' '}
            · 2025 Form 8949 {copy.box} {row.box} → Schedule D {copy.line} {scheduleLine[row.box]}{' '}
            <small>USD · {id.slice(0, 12)}</small>
          </h3>
          <dl>
            <dt>{copy.rows}</dt>
            <dd>{row.rows}</dd>
            <dt>(d) {tr.proceeds}</dt>
            <dd>{row.proceeds}</dd>
            <dt>(e) {tr.costBasis}</dt>
            <dd>{row.costBasis}</dd>
            <dt>(g) {copy.adjustment}</dt>
            <dd>{row.adjustment ?? '—'}</dd>
            <dt>(h) {tr.gain}</dt>
            <dd>{row.gain}</dd>
          </dl>
        </section>
      ))
    );
  }
  return (
    <article className="ledger-print schedule-review">
      <div className="ledger-tools">
        <Link prefetch={false} href={'/report/saved/' + id + '/figures'}>
          {tr.figures}
        </Link>
        <PrintButton label={tr.printLedger.print} />
        <span>
          {copy.guide} ·{' '}
          <a href="https://www.irs.gov/pub/irs-prior/f8949--2025.pdf" referrerPolicy="no-referrer">
            Form 8949
          </a>{' '}
          ·{' '}
          <a
            href="https://www.irs.gov/pub/irs-prior/f1040sd--2025.pdf"
            referrerPolicy="no-referrer"
          >
            Schedule D
          </a>
        </span>
      </div>
      <h1>{copy.title} · USD</h1>
      <p>{copy.warning}</p>
      <p>
        {tr.reportId} <code>{id}</code>
        <br />
        {tr.printLedger.issues} · {report.issues.length}
      </p>
      {statement && (
        <>
          <h2>{copy.statement}</h2>
          <p>
            {copy.account} <bdi>{statement.accountName}</bdi> · <code>{statement.statementId}</code>
          </p>
          <p>
            {copy.needsReview} · {review.unresolved}
          </p>
          <div className="schedule-groups">{groups(review.drafts)}</div>
          {review.proposals.length > 0 && (
            <section className="schedule-conditional">
              <h2>{copy.proposals}</h2>
              <p>{copy.verify}</p>
              <div className="schedule-groups">{groups(review.proposals)}</div>
            </section>
          )}
        </>
      )}
      {account && (
        <>
          <h2>{copy.confirmed}</h2>
          <p>
            {copy.account} <bdi>{account.accountName}</bdi> · {copy.excluded} · {review.excluded}
          </p>
          <div className="schedule-groups">{groups(review.confirmed)}</div>
        </>
      )}
    </article>
  );
}
