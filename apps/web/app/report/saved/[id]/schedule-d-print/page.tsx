import Link from 'next/link';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { verifiedPrintReport } from '../verified-print-report';
import { PrintButton } from '../ledger-print/print-button';
import { exclusionGroups, ExclusionLinks, ExclusionList } from './exclusions';
import { GroupSheets } from './group-sheet';
import { contributingRows, groupRows, pageSize, type Selection } from './contributors';
import { scheduleCopy } from './copy';
import { scheduleLine, scheduleReview } from './review';
import '../ledger-print/ledger.css';
import './schedule.css';

export default async function ScheduleD({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Selection>;
}) {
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
  const selection = (await searchParams) ?? {};
  const { printGroup, group, offset, sale } = selection;
  const allGroups = [...review.drafts, ...review.proposals, ...review.confirmed];
  if (printGroup !== undefined) {
    const valid =
      typeof printGroup === 'string' &&
      group === undefined &&
      offset === undefined &&
      sale === undefined;
    const packet = valid && printGroup === 'all';
    const keys = packet ? allGroups.map((row) => row.key) : valid ? [printGroup] : [];
    return (
      <GroupSheets
        id={id}
        lang={lang}
        issues={report.issues.length}
        groups={keys.map((key) => groupRows(report, review, key))}
        {...(packet
          ? { packet: { unresolved: review.unresolved, excluded: review.excluded } }
          : {})}
      />
    );
  }
  const reasons = exclusionGroups(report, lang);
  const reason = reasons.find((r) => r.key === group);
  const selected = reason ? undefined : contributingRows(report, review, selection);
  const browse = (group: string, offset = 0) =>
    '?group=' + group + '&offset=' + offset + '#schedule-items';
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
          <a className="schedule-browse" id={'subtotal-' + row.key} href={browse(row.key)}>
            {copy.inspect} · {copy.box} {row.box}
            {'status' in row && row.status === 'verify_basis_correction'
              ? ' · ' + copy.proposals
              : ''}
          </a>
          <a className="schedule-browse schedule-full" href={'?printGroup=' + row.key}>
            {copy.fullSheet} · {copy.box} {row.box}
            {'status' in row && row.status === 'verify_basis_correction'
              ? ' · ' + copy.proposals
              : ''}
          </a>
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
        {allGroups.length > 0 && (
          <a id="all-sheets" href="?printGroup=all">
            {copy.packet} ({allGroups.length})
          </a>
        )}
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
          <ExclusionLinks groups={reasons} statement lang={lang} />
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
          <ExclusionLinks groups={reasons} statement={false} lang={lang} />
          <div className="schedule-groups">{groups(review.confirmed)}</div>
        </>
      )}
      {reason && <ExclusionList group={reason} selection={selection} lang={lang} />}
      {selected === null && (
        <p className="schedule-browse" id="schedule-items" role="alert">
          {copy.invalid}
        </p>
      )}
      {selected && (
        <section className="schedule-browse" id="schedule-items" tabIndex={-1}>
          <h2>
            {'status' in selected.subtotal
              ? selected.subtotal.status === 'draft'
                ? copy.statement
                : copy.proposals
              : copy.confirmed}{' '}
            · {copy.box} {selected.subtotal.box} · USD
          </h2>
          <p>
            {copy.rows} {selected.start + 1}–{selected.start + selected.rows.length} /{' '}
            {selected.subtotal.rows}
          </p>
          <ol start={selected.start + 1}>
            {selected.rows.map(({ source, columns: c, indices }) => (
              <li key={source}>
                <strong>
                  {typeof source === 'number' ? copy.lineNumber : copy.disposal} <bdi>{source}</bdi>
                </strong>
                {typeof c.description === 'string' && (
                  <p>
                    <bdi>{c.description}</bdi>
                  </p>
                )}
                <dl>
                  <dt>(d) {tr.proceeds}</dt>
                  <dd>{c.proceeds}</dd>
                  <dt>(e) {tr.costBasis}</dt>
                  <dd>{c.costBasis}</dd>
                  <dt>(g) {copy.adjustment}</dt>
                  <dd>{c.adjustment ?? '—'}</dd>
                  <dt>(h) {tr.gain}</dt>
                  <dd>{c.gain}</dd>
                </dl>
                {indices.map((index) => (
                  <a
                    key={index}
                    className="schedule-sale"
                    id={'schedule-sale-' + index}
                    href={
                      '/report/saved/' +
                      id +
                      '/figures?' +
                      new URLSearchParams({
                        path: '/disposals/' + index + '/gain',
                        worksheet: 'schedule',
                      })
                    }
                  >
                    {copy.traceSale} #{index + 1}
                  </a>
                ))}
              </li>
            ))}
          </ol>
          <nav aria-label={copy.inspect}>
            {selected.start > 0 && (
              <a href={browse(selected.subtotal.key, selected.start - pageSize)}>{copy.previous}</a>
            )}
            {selected.start + pageSize < selected.subtotal.rows && (
              <a href={browse(selected.subtotal.key, selected.start + pageSize)}>{copy.next}</a>
            )}
            <a href={'#subtotal-' + selected.subtotal.key}>{copy.back}</a>
          </nav>
        </section>
      )}
    </article>
  );
}
