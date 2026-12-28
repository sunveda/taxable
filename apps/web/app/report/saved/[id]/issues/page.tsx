import { hash } from 'node:crypto';
import {
  canonicalJson,
  issueSourceRows,
  issueSourceSelection,
} from '@svdt/tax-engine/report-provenance';
import { savedReportFilename, sourceEvidenceFilename } from '../download-filenames';
import { sourceEvidenceDocument } from '../source-evidence/document';
import Link from 'next/link';
import { issueReturn } from '../../comparison-return';
import { issueLabel } from '../../../../fixes/issue-types';
import { OriginalRows } from '../../../../original-rows';
import { snapshotIdPattern, type Calculation } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { t } from '../../../../../lib/i18n';
import { getSession } from '../../../../../lib/session';

type Query = {
  fromIssue?: string | string[];
  rank?: string | string[];
  source?: string | string[];
};

function position(value: unknown) {
  return typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : null;
}

export default async function SavedQueue({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  const { id } = await params;
  const { rank, source, fromIssue } = await searchParams;
  const { userId, lang } = await getSession();
  const { report: tr, fixes, yearLabel } = t(lang);
  const backend = getBackend();
  const number = position(rank === undefined ? '1' : rank);
  const selected = position(source);
  const invalid = <p role="alert">{tr.archivedError}</p>;
  if (
    backend.mode !== 'api' ||
    !snapshotIdPattern.test(id) ||
    !number ||
    (source !== undefined && !selected)
  )
    return invalid;
  const report = await backend
    .downloadSavedCalculation(userId, id, true)
    .then((r) => r.json() as Promise<Calculation>)
    .catch(() => null);
  if (!report || report.provenance?.reportId !== id || !Array.isArray(report.issues))
    return invalid;
  const total = report.issues.length;
  const back = issueReturn(fromIssue, id, total);
  const context = back ? '&fromIssue=' + encodeURIComponent(back.from) : '';
  const path = '/report/saved/' + id + '/issues';
  const header = (
    <>
      <h1>{tr.archivedQueue}</h1>
      {(report.rulePack?.id === 'jp' || report.rulePack?.id === 'us') &&
        Number.isInteger(report.taxYear) && (
          <p className="figure-id">
            <strong>
              {t(lang).jurisdiction[report.rulePack.id]} · {yearLabel(report.taxYear)}
            </strong>
            {report.timeZone && ' · ' + report.timeZone}
            {report.reportingCurrency && ' · ' + report.reportingCurrency}
          </p>
        )}
      <Link href="/report/saved">{tr.history}</Link>
      {back && (
        <p>
          <a href={back.href}>{tr.backToIssue}</a>
        </p>
      )}
      <p className="figure-id">
        <a href={'/report/saved/' + id + '/download'}>
          {tr.downloadSaved} · <code>{id}</code>
        </a>
      </p>
      <p>{tr.archivedScope}</p>
    </>
  );
  if (!total && rank === undefined && source === undefined)
    return (
      <>
        {header}
        <p>{tr.archivedEmpty}</p>
      </>
    );
  const issue = report.issues[number - 1];
  if (
    !issue ||
    typeof issue.id !== 'string' ||
    typeof issue.kind !== 'string' ||
    !Number.isInteger(issue.taxYear) ||
    (issue.asset !== null && typeof issue.asset !== 'string') ||
    !Array.isArray(issue.eventIds) ||
    !issue.eventIds.every((event) => typeof event === 'string' && event.trim()) ||
    typeof issue.impactKnown !== 'boolean' ||
    (issue.impactKnown &&
      (typeof issue.impact?.min !== 'string' ||
        typeof issue.impact.max !== 'string' ||
        typeof report.reportingCurrency !== 'string'))
  )
    return invalid;

  // Resolve only positions in this verified issue. Transfer rows belong to their original legs.
  const sources = issueSourceRows(issue.eventIds, report.transferMatches ?? []);
  if (!sources) return invalid;
  const chosen = selected ? sources[selected - 1] : undefined;
  const event = chosen?.sourceEventId;
  const sourceHref = (index: number) =>
    path + '?rank=' + number + '&source=' + index + context + '#saved-rows';
  const sourceLabel = (index: number, role: 'direct' | 'withdrawal' | 'deposit') =>
    tr.issueSourcePosition(index, sources.length) +
    ' · ' +
    (role === 'direct' ? tr.sourceTransaction : tr.correctionSourceRole[role]);
  if (selected && !event) return invalid;
  const evidence = event ? await backend.savedSource(userId, id, event).catch(() => null) : null;
  const verified =
    evidence && evidence.eventId === event && snapshotIdPattern.test(evidence.sha256)
      ? evidence
      : null;
  const selection =
    verified && selected
      ? hash(
          'sha256',
          canonicalJson(
            issueSourceSelection(
              number,
              selected,
              sourceEvidenceDocument(id, verified, undefined, '2'),
            ),
          ),
        )
      : null;
  return (
    <>
      {header}
      <h2>{tr.issuePosition(number, total)}</h2>
      <nav className="comparison-pages">
        {number > 1 && (
          <Link prefetch={false} href={path + '?rank=' + (number - 1) + context}>
            {tr.issuePrev}
          </Link>
        )}
        {number < total && (
          <Link prefetch={false} href={path + '?rank=' + (number + 1) + context}>
            {tr.issueNext}
          </Link>
        )}
      </nav>
      {total > 1 && (
        <form action={path} method="get">
          {back && <input type="hidden" name="fromIssue" value={back.from} />}
          <label>
            {tr.issueRank}{' '}
            <input
              type="number"
              min="1"
              max={total}
              required
              name="rank"
              key={number}
              defaultValue={number}
            />
          </label>
          <button type="submit">{tr.viewIssue}</button>
        </form>
      )}
      <section className="card figure-id">
        <h2>
          {issueLabel(issue.kind, lang)}
          {issue.asset && ' · ' + issue.asset}
        </h2>
        <p>
          {yearLabel(issue.taxYear)} · <code>{issue.id}</code>
        </p>
        <p>
          {issue.impactKnown ? (
            <>
              {fixes.impact} · {issue.impact.min} – {issue.impact.max} {report.reportingCurrency}
            </>
          ) : (
            fixes.unknown
          )}
        </p>
        {!sources.length ? (
          <p>{tr.issueEventMissing}</p>
        ) : (
          <ul>
            {sources.map(({ sourceEventId: key, sourceRole }, i) => (
              <li key={key}>
                <Link
                  prefetch={false}
                  aria-current={event === key ? 'location' : undefined}
                  href={sourceHref(i + 1)}
                >
                  {sourceLabel(i + 1, sourceRole)} · <code>{key}</code> · {tr.issueSource}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {event && chosen && selected && (
        <div id="saved-rows" tabIndex={-1}>
          <h2 id="selected-source" className="figure-id">
            {sourceLabel(selected, chosen.sourceRole)} · <code>{event}</code>
          </h2>
          {chosen.sourceRole !== 'direct' && (
            <p className="figure-id">
              {tr.issueTransfer} · <code>{chosen.eventId}</code>
            </p>
          )}
          {sources.length > 1 && (
            <nav className="comparison-pages" aria-labelledby="selected-source">
              {selected > 1 && <a href={sourceHref(selected - 1)}>{tr.issueSourcePrev}</a>}
              {selected < sources.length && (
                <a href={sourceHref(selected + 1)}>{tr.issueSourceNext}</a>
              )}
            </nav>
          )}
          {verified ? (
            <>
              <OriginalRows row={verified} lang={lang} />
              <p className="figure-id">
                SHA-256 <code>{verified.sha256}</code>
              </p>
              <a
                href={
                  '/report/saved/' +
                  id +
                  '/source-evidence?' +
                  new URLSearchParams({ eventId: event, version: '2' })
                }
              >
                {tr.downloadSource}
              </a>
              {selection && (
                <details>
                  <summary>{tr.verifyOffline}</summary>
                  <p>{tr.verifyIssueFiles}</p>
                  <a href={'/report/saved/' + id + '/download?verify=1'}>{tr.downloadSaved}</a>
                  <pre className="verification-commands">
                    <code>
                      {[
                        'files="$HOME/Downloads"',
                        'csv="$files/original.csv"',
                        `evidence="$files/${sourceEvidenceFilename(id, event, undefined, '2')}"`,
                        `report="$files/${savedReportFilename(id)}"`,
                        `pnpm --filter @svdt/api --silent report check-issue-source "$evidence" "$report" "$csv" ${id} ${number} ${selected} ${selection}`,
                      ].join('\n')}
                    </code>
                  </pre>
                </details>
              )}
            </>
          ) : (
            <p role="alert">{tr.issueNoSource}</p>
          )}
        </div>
      )}
    </>
  );
}
