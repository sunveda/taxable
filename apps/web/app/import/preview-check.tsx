'use client';
import Link from 'next/link';
import { ConflictDownload, WriteDetails } from './write-details';
import type { ImportSummary } from '../../lib/api-types';
import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import type {
  CsvPreview,
  PreviewInput,
  PreviousFile,
  summarizeImportIssues,
} from '../../lib/preview-import';
import { t, type Lang } from '../../lib/i18n';
import { PreviewLineLookup } from './preview-warning-lookup';
import { WorkbookLines } from './workbook-lines';
import { downloadFile } from '../../lib/download-json';

export type PreviewHistory =
  | readonly (PreviousFile & {
      id: string;
      displayDate: string;
      warningCount: number;
      upserted?: number;
      writeDetails?: ImportSummary['writeDetails'];
      hasConflictReport?: true;
    })[]
  | null;

export function PreviewCheck({
  getEarlierFile,
  lang,
  onUnrecognized,
  history,
}: {
  lang: Lang;
  getEarlierFile: () => File | undefined;
  onUnrecognized: () => void;
  history: PreviewHistory;
}) {
  const [snapshot, setSnapshot] = useState<PreviewHistory>(null);
  const tr = t(lang).importPage;
  const [result, setResult] = useState<CsvPreview | 'checking'>();
  const active = useRef<Worker | null>(null);
  const { pending } = useFormStatus();
  useEffect(
    () => () => {
      active.current?.terminate();
      active.current = null;
    },
    [],
  );

  function check(form: HTMLFormElement) {
    const data = new FormData(form);
    const file = data.get('file');
    const earlierFile = getEarlierFile();
    const input: PreviewInput = {
      ...(earlierFile && { earlierFile }),
      file: file instanceof File ? file : null,
      history:
        history?.map(({ accountName, importerId, sha256 }) => ({
          accountName,
          importerId,
          ...(sha256 && { sha256 }),
        })) ?? null,
      account: String(data.get('account') ?? ''),
      importerId: String(data.get('importerId') ?? ''),
    };
    try {
      const worker = new Worker(new URL('./preview.worker.ts', import.meta.url), {
        type: 'module',
      });
      active.current = worker;
      setResult('checking');
      function finish(response: CsvPreview) {
        if (active.current !== worker) return;
        worker.terminate();
        active.current = null;
        // Resolve positions against the exact list checked, even after a page refresh.
        setSnapshot(history);
        setResult(response);
        if (!response.ok && response.error === 'unknownFormat' && !response.selected)
          onUnrecognized();
      }
      worker.onmessage = ({ data }: MessageEvent<CsvPreview>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish({ ok: false, error: 'checkFailed' });
      worker.postMessage(input);
    } catch {
      active.current?.terminate();
      active.current = null;
      setResult({ ok: false, error: 'checkFailed' });
    }
  }

  return (
    <>
      <div>
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={({ currentTarget }) => {
            if (result) {
              active.current?.terminate();
              active.current = null;
              setSnapshot(null);
              setResult(undefined);
            } else if (currentTarget.form) check(currentTarget.form);
          }}
        >
          {result === 'checking' ? tr.cancelCheck : result ? tr.clearCheck : tr.checkFile}
        </button>
        <p className="small muted">{tr.localCheck}</p>
      </div>
      <div role="status" aria-live="polite">
        {result === 'checking' ? (
          tr.checking
        ) : result ? (
          <PreviewResult result={result} lang={lang} snapshot={snapshot} />
        ) : null}
      </div>
    </>
  );
}

export function PreviewResult({
  result,
  lang,
  snapshot,
}: {
  result: CsvPreview;
  lang: Lang;
  snapshot?: PreviewHistory;
}) {
  const tr = t(lang).importPage;
  if (!result.ok)
    return (
      <p className="notice error">
        {result.line ? <strong>{tr.line(result.line)} · </strong> : null}
        {result.selected
          ? tr.requiredHeader(result.selected.name, result.selected.requiredColumns) +
            (result.selected.exactColumns ? ' ' + tr.exactHeaderHint : '')
          : { ...tr.errors, ...tr.checkErrors }[result.error]}{' '}
        {result.matches?.join(' / ')}
      </p>
    );
  const identical =
    result.comparison && 'identical' in result.comparison && result.comparison.identical;
  return (
    <section className="card">
      <h2>{tr.checkTitle}</h2>
      <FileHistory
        matches={result.fileMatches}
        snapshot={snapshot}
        lang={lang}
        title={
          identical ? tr.bothFileHistory : result.comparison ? tr.currentFileHistory : undefined
        }
      />
      <p>
        <strong>{result.name}</strong> · {result.encoding === 'utf-8' ? 'UTF-8' : 'Shift_JIS'}
      </p>
      {!result.verified && <p className="notice warn small">{tr.unverifiedNote}</p>}
      <p className="row">
        <span className="badge">{tr.rows(result.stats.rows)}</span>
        <span className="badge">{tr.parsedRows(result.stats.imported)}</span>
        <span className="badge">{tr.skipped(result.stats.skipped)}</span>
        <span className="badge">{tr.previewEvents(result.events)}</span>
      </p>
      <UnmatchedStaking report={result.unmatchedStaking} lang={lang} />
      <StakingPairs report={result.stakingPairs} lang={lang} />
      {result.comparison && (
        <ExportComparison comparison={result.comparison} lang={lang} snapshot={snapshot} />
      )}
      <IssueDetails result={result} lang={lang} />
      <p className="small">{tr.checkLimit}</p>
    </section>
  );
}

function UnmatchedStaking({
  report,
  lang,
  earlier = false,
}: {
  report: Extract<CsvPreview, { ok: true }>['unmatchedStaking'];
  lang: Lang;
  earlier?: boolean;
}) {
  if (!report) return null;
  const tr = t(lang).importPage;
  return (
    <details className="explain import-guide">
      <summary>
        {earlier ? tr.earlierUnmatchedStaking(report.count) : tr.unmatchedStaking(report.count)}
      </summary>
      <p className="small">{tr.unmatchedStakingHint}</p>
      <ul className="staking-pairs">
        {report.examples.map(({ direction, stakingLine, reason }) => (
          <li key={stakingLine}>
            <strong>{tr.unmatchedLine(stakingLine, direction)}</strong>
            <div className="small">{tr.unmatchedReason[reason]}</div>
          </li>
        ))}
      </ul>
      <IssueDownload
        file={report.file}
        lang={lang}
        filename={earlier ? 'svdt-earlier-kraken-unmatched.csv' : 'svdt-kraken-unmatched.csv'}
        label={earlier ? tr.earlierUnmatchedDownload : tr.unmatchedDownload}
      />
    </details>
  );
}

function StakingPairs({
  report,
  lang,
  earlier = false,
}: {
  report: Extract<CsvPreview, { ok: true }>['stakingPairs'];
  lang: Lang;
  earlier?: boolean;
}) {
  if (!report) return null;
  const tr = t(lang).importPage;
  return (
    <details className="explain import-guide">
      <summary>
        {earlier ? tr.earlierStakingPairs(report.count) : tr.stakingPairs(report.count)}
      </summary>
      <p className="small">{tr.stakingHint}</p>
      <ul className="staking-pairs">
        {report.examples.map(({ direction, spotLine, stakingLine }) => (
          <li key={stakingLine}>
            {direction === 'stake'
              ? tr.stakePair(spotLine, stakingLine)
              : tr.unstakePair(stakingLine, spotLine)}
          </li>
        ))}
      </ul>
      <IssueDownload
        file={report.file}
        lang={lang}
        filename={earlier ? 'svdt-earlier-kraken-staking.csv' : 'svdt-kraken-staking.csv'}
        label={earlier ? tr.earlierStakingDownload : tr.stakingDownload}
      />
    </details>
  );
}

function FileHistory({
  matches,
  snapshot,
  lang,
  title,
  earlier = false,
}: {
  matches: Extract<CsvPreview, { ok: true }>['fileMatches'];
  snapshot: PreviewHistory | undefined;
  lang: Lang;
  title: string | undefined;
  earlier?: boolean;
}) {
  if (matches === undefined) return null;
  const tr = t(lang).importPage;
  const newest = matches?.same[0];
  const latestReceipt = newest !== undefined ? snapshot?.[newest]?.id : undefined;
  return (
    <div role={title ? 'group' : undefined} aria-label={title}>
      {title && <strong>{title}</strong>}
      {matches === null ? (
        <p className="notice warn small">{tr.fileCheckUnavailable}</p>
      ) : (
        <div
          className={
            matches.same.length || matches.other.length || matches.unchecked
              ? 'notice warn'
              : 'muted small'
          }
        >
          {matches.same.length || matches.other.length ? (
            <>
              <strong>{tr.previousFile(matches.same.length, matches.other.length)}</strong>
              <p>
                {earlier
                  ? !matches.same.length
                    ? tr.earlierOtherOnly
                    : tr.earlierMatchNote
                  : tr.reimportNote}
              </p>
              {latestReceipt && (
                <Link
                  prefetch={false}
                  target="_blank"
                  rel="noopener"
                  href={{ pathname: '/transactions', query: { importId: latestReceipt } }}
                >
                  {tr.previousFileLink}
                </Link>
              )}
              {snapshot && (
                <>
                  <ReceiptMatches
                    title={tr.sameReceipts}
                    indices={matches.same}
                    snapshot={snapshot}
                    lang={lang}
                  />
                  <ReceiptMatches
                    title={tr.otherReceipts}
                    indices={matches.other}
                    snapshot={snapshot}
                    lang={lang}
                  />
                </>
              )}
            </>
          ) : (
            matches.unchecked === 0 && tr.noFileMatch
          )}
          {matches.unchecked > 0 && <p>{tr.uncheckedFiles(matches.unchecked)}</p>}
        </div>
      )}
    </div>
  );
}

function ExportComparison({
  comparison,
  snapshot,
  lang,
}: {
  snapshot: PreviewHistory | undefined;
  comparison: NonNullable<Extract<CsvPreview, { ok: true }>['comparison']>;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  if ('error' in comparison)
    return (
      <p className="notice error">
        {'line' in comparison ? (
          <>
            <strong>{tr.earlierLine(tr.line(comparison.line))}</strong>{' '}
            {tr.checkErrors[comparison.error]}
          </>
        ) : comparison.error === 'earlierWorkbook' ? (
          <>
            {tr.earlierWorkbookFailed} {tr[comparison.reason]}
          </>
        ) : comparison.error === 'format' ? (
          tr.earlierMismatch(comparison.detected, comparison.expected)
        ) : comparison.error === 'ambiguousFormat' ? (
          tr.earlierAmbiguous(comparison.matches.join(' / '), comparison.expected)
        ) : comparison.error === 'unknownFormat' ? (
          tr.earlierHeader(comparison.expected, comparison.requiredColumns.join(', '))
        ) : (
          tr.earlierErrors[comparison.error]
        )}
      </p>
    );
  const { counts, examples, earlierWarnings, earlierRepeats, earlierSkipped, timing, feeChanges } =
    comparison;
  return (
    <section className="notice">
      <h3>{tr.comparisonTitle}</h3>
      <p className="small">{tr.comparisonHint}</p>
      {comparison.preparedWorkbook && <p className="small">{tr.earlierWorkbookConverted}</p>}
      {comparison.earlierLocations && (
        <WorkbookLines locations={comparison.earlierLocations} earlier lang={lang} />
      )}
      {comparison.identical ? (
        <p className="notice warn">
          {comparison.preparedWorkbook ? tr.samePreparedCsv : tr.identicalExports}
        </p>
      ) : (
        <FileHistory
          matches={comparison.fileMatches}
          snapshot={snapshot}
          lang={lang}
          title={tr.earlierFileHistory}
          earlier
        />
      )}
      <p className="row">
        {(['current_only', 'changed', 'unchanged', 'earlier_only'] as const).map((status) => (
          <span
            className={status === 'changed' && counts.changed ? 'badge warn' : 'badge'}
            key={status}
          >
            {tr.comparisonStatus[status]} ({counts[status]})
          </span>
        ))}
      </p>
      <p>{tr.earlierIssues(earlierWarnings, earlierRepeats, earlierSkipped)}</p>
      <UnmatchedStaking report={comparison.earlierUnmatchedStaking} lang={lang} earlier />
      <StakingPairs report={comparison.earlierStakingPairs} lang={lang} earlier />
      {feeChanges && (
        <div className="notice warn">
          <strong>{tr.feeChangesTitle}</strong>
          <p className="small">{tr.feeChangesHint}</p>
          <p className="row">
            {(['added', 'removed', 'changed'] as const).map((change) => (
              <span className="badge" key={change}>
                {tr.feeChangesLabels[change]} ({feeChanges.counts[change]})
              </span>
            ))}
          </p>
          <ul>
            {feeChanges.examples.map(({ change, current, earlier }) => (
              <li key={current}>
                {tr.feeChangesLabels[change]} · {tr.comparisonPair(current, earlier)}
              </li>
            ))}
          </ul>
          <IssueDownload
            lang={lang}
            file={feeChanges.file}
            filename="svdt-withdrawal-fee-changes.csv"
            label={tr.feeChangesDownload}
          />
        </div>
      )}
      {timing && (
        <details className="explain import-guide">
          <summary>{tr.timingTitle}</summary>
          <p className="small">{tr.timingHint}</p>
          {(['current_only', 'earlier_only'] as const).map((side) => {
            const group = timing.counts[side];
            if (!counts[side]) return null;
            return (
              <div key={side}>
                <strong>
                  {tr.comparisonStatus[side]} ({counts[side]})
                </strong>
                <p className="row">
                  {(['before', 'within', 'after', 'unknown'] as const).map((position) =>
                    position === 'unknown' && !group.unknown ? null : (
                      <span key={position} className="badge">
                        {tr.timingLabels[position]} ({group[position]})
                      </span>
                    ),
                  )}
                </p>
              </div>
            );
          })}
          <IssueDownload
            lang={lang}
            file={timing.file}
            filename="svdt-comparison-timing.csv"
            label={tr.timingDownload}
          />
        </details>
      )}
      {comparison.differentIds && (
        <div className="notice warn">
          <strong>{tr.differentIds(comparison.differentIds.count)}</strong>
          <p>{tr.differentIdsHint}</p>
          <ul>
            {comparison.differentIds.examples.map(
              ({ current, earlier, currentCount, earlierCount }) => (
                <li key={current}>
                  {tr.differentIdsLines(current, currentCount, earlier, earlierCount)}
                </li>
              ),
            )}
          </ul>
          <IssueDownload
            lang={lang}
            file={comparison.differentIds.file}
            filename="svdt-different-id-matches.csv"
            label={tr.differentIdsDownload}
          />
        </div>
      )}
      {comparison.earlierIssueFile && (
        <IssueDownload
          lang={lang}
          file={comparison.earlierIssueFile}
          filename="svdt-earlier-csv-issues.csv"
          label={tr.earlierIssueDownload}
        />
      )}
      {comparison.conflicts && (
        <div className="notice warn">
          <strong>{tr.comparisonConflicts(comparison.conflicts.count)}</strong>
          <p>{tr.comparisonSides(comparison.conflicts.affected)}</p>
          <p className="small">{tr.comparisonConflictHint}</p>
          <IssueDownload
            lang={lang}
            file={comparison.conflicts.file}
            filename="svdt-comparison-conflicts.csv"
            label={tr.comparisonConflictDownload}
          />
        </div>
      )}
      {examples.length > 0 && (
        <>
          <strong>{tr.comparisonExamples}</strong>
          <ul>
            {examples.map(({ current, earlier, fields }, index) => (
              <li key={index}>
                {tr.comparisonPair(current, earlier)} ·{' '}
                {fields.map((field) => tr.differenceNames[field]).join(', ')}
              </li>
            ))}
          </ul>
          <strong>{tr.comparisonFields}</strong>
          <p className="small">{tr.comparisonFieldsHint}</p>
          {comparison.byField.map(({ field, count, examples: pairs, file }) => (
            <details className="explain" key={field}>
              <summary>
                {tr.differenceNames[field]} ({count})
              </summary>
              <ul>
                {pairs.map(({ current, earlier }, index) => (
                  <li key={index}>{tr.comparisonPair(current, earlier)}</li>
                ))}
              </ul>
              <IssueDownload
                lang={lang}
                file={file}
                filename={'svdt-comparison-' + field + '.csv'}
                label={tr.comparisonFieldDownload(tr.differenceNames[field])}
              />
            </details>
          ))}
        </>
      )}
      <IssueDownload
        lang={lang}
        file={comparison.file}
        filename="svdt-csv-comparison.csv"
        label={tr.comparisonDownload}
      />
    </section>
  );
}

export function GeneratedIdDetails({
  report,
  lang,
}: {
  report: ReturnType<typeof summarizeImportIssues>['generatedIds'];
  lang: Lang;
}) {
  if (!report) return null;
  const tr = t(lang).importPage;
  return (
    <div className="notice warn">
      <strong>{tr.generatedIds(report.count)}</strong>
      <p>{tr.generatedHint}</p>
      {report.repeated > 0 && (
        <>
          <p>{tr.generatedRepeats(report.repeated)}</p>
          <ul>
            {report.examples.map(({ line, firstLine }) => (
              <li key={line}>{tr.repeatPair(line, firstLine)}</li>
            ))}
          </ul>
        </>
      )}
      {report.normalized && (
        <>
          <p>
            <strong>{tr.normalizedRows(report.normalized.count)}</strong> {tr.normalizedHint}
          </p>
          <ul>
            {report.normalized.examples.map(({ line, firstLine }) => (
              <li key={line}>{tr.repeatPair(line, firstLine)}</li>
            ))}
          </ul>
          <IssueDownload
            lang={lang}
            file={report.normalized.file}
            filename="svdt-equivalent-rows.csv"
            label={tr.normalizedDownload}
          />
        </>
      )}
      {report.identified && (
        <>
          <p>
            <strong>{tr.identifiedRows(report.identified.count)}</strong> {tr.identifiedHint}
          </p>
          <ul>
            {report.identified.examples.map(({ line, supplied }) => (
              <li key={line}>{tr.identifiedPair(line, supplied)}</li>
            ))}
          </ul>
          <IssueDownload
            lang={lang}
            file={report.identified.file}
            filename="svdt-supplied-id-matches.csv"
            label={tr.identifiedDownload}
          />
        </>
      )}
      <IssueDownload
        lang={lang}
        file={report.file}
        filename="svdt-generated-ids.csv"
        label={tr.generatedDownload}
      />
    </div>
  );
}

export function IssueDetails({
  result,
  lang,
  repeatHint,
}: {
  result: ReturnType<typeof summarizeImportIssues>;
  lang: Lang;
  repeatHint?: string;
}) {
  const tr = t(lang).importPage;
  return (
    <>
      <GeneratedIdDetails report={result.generatedIds} lang={lang} />
      {result.repeats > 0 && (
        <div className="notice warn">
          <strong>{tr.repeatedIds(result.repeats)}</strong>
          <p>{repeatHint ?? tr.repeatHint}</p>
          <PreviewLineLookup report={result} lang={lang} />
          {result.repeatDetails && (
            <IssueDownload
              file={result.repeatDetails}
              lang={lang}
              filename="svdt-repeat-details.csv"
              label={tr.downloadRepeatDetails}
            />
          )}
          {result.skippedPairs && <p>{tr.blockedPairsPreview(result.skippedPairs)}</p>}
          {result.pairConflicts && (
            <details className="explain import-guide">
              <summary>{tr.pairConflictSummary}</summary>
              <p className="small">{tr.pairConflictHint}</p>
              <ul className="small">
                {result.pairConflicts.examples.map(({ line, withdrawalLine, feeLine }, index) => (
                  <li key={index}>
                    <strong>{line === null ? tr.unknownPairLine : tr.line(line)}</strong>
                    {withdrawalLine !== undefined && (
                      <div>{tr.firstWithdrawalId(withdrawalLine)}</div>
                    )}
                    {feeLine !== undefined && <div>{tr.firstFeeId(feeLine)}</div>}
                  </li>
                ))}
              </ul>
              <IssueDownload
                lang={lang}
                file={result.pairConflicts.file}
                filename="svdt-skipped-withdrawal-lines.csv"
                label={tr.downloadPairConflicts}
              />
            </details>
          )}
          {result.conflictFile && (
            <>
              <p>
                <strong>{tr.differingRepeats(result.conflicts)}</strong> {tr.reviewRepeats}
              </p>
              <ul>
                {result.conflictExamples.map(({ line, firstLine }, index) => (
                  <li key={index}>{tr.repeatPair(line, firstLine)}</li>
                ))}
              </ul>
              <details className="explain import-guide">
                <summary>{tr.changedFields}</summary>
                <p className="small">{tr.changedFieldsHint}</p>
                {result.differences.map(({ field, count, examples }) => (
                  <div key={field}>
                    <strong>
                      {tr.differenceNames[field]} ({count})
                    </strong>
                    <ul>
                      {examples.map(({ line, firstLine }, index) => (
                        <li key={index}>{tr.repeatPair(line, firstLine)}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </details>
              <IssueDownload
                file={result.conflictFile}
                lang={lang}
                filename="svdt-csv-differing-repeats.csv"
                label={tr.downloadConflicts}
              />
            </>
          )}
          {result.repeatExamples.length > 0 && (
            <>
              <p>{tr.matchingRepeats(result.repeats - result.conflicts)}</p>
              <ul>
                {result.repeatExamples.map(({ line, firstLine }, index) => (
                  <li key={index}>{tr.repeatPair(line, firstLine)}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {result.unitConflicts && (
        <div className="notice warn">
          <strong>{tr.unitConflicts(result.unitConflicts.count)}</strong>
          <p className="small">{tr.unitConflictHint}</p>
          <ul className="small">
            {result.unitConflicts.examples.map(({ line, pairs }, index) => (
              <li key={index} style={{ overflowWrap: 'anywhere' }}>
                <strong>{tr.line(line)}</strong>
                {pairs.map(([amount, unit]) => (
                  <div key={amount}>
                    <code>{amount}</code> / <code>{unit}</code>
                  </div>
                ))}
              </li>
            ))}
          </ul>
          <IssueDownload
            file={result.unitConflicts.file}
            lang={lang}
            filename="svdt-unit-conflicts.csv"
            label={tr.unitConflictDownload}
          />
        </div>
      )}
      {result.warnings.length ? (
        <>
          <h3>{tr.warnings}</h3>
          <PreviewLineLookup groups={result.warnings} lang={lang} />
          <p className="muted small">{tr.exampleLines}</p>
          <ul>
            {result.warnings.map((group) => (
              <li key={group.code}>
                {tr.warningTypeCount(tr.warningTypeNames[group.code], group.count)} ·{' '}
                {group.examples.map((line) => tr.line(line)).join(' · ')}
                <IssueDownload
                  file={group.file}
                  lang={lang}
                  filename={`svdt-preview-${group.code}.csv`}
                  label={tr.downloadPreviewType(tr.warningTypeNames[group.code])}
                />
              </li>
            ))}
          </ul>
        </>
      ) : !result.repeats ? (
        <p>{tr.checkedClean}</p>
      ) : null}
      {result.issueFile && (
        <>
          <IssueDownload
            file={result.issueFile}
            lang={lang}
            filename="svdt-csv-issues.csv"
            label={tr.downloadIssues}
          />
          <p className="small muted">{tr.issueContents}</p>
        </>
      )}
    </>
  );
}

function ReceiptMatches({
  title,
  indices,
  snapshot,
  lang,
}: {
  title: string;
  indices: readonly number[];
  snapshot: NonNullable<PreviewHistory>;
  lang: Lang;
}) {
  const [start, setStart] = useState(0);
  const tr = t(lang).importPage;
  const size = 5;
  if (!indices.length) return null;
  const page = indices.slice(start, start + size);
  return (
    <details className="explain import-guide" style={{ overflowWrap: 'anywhere' }}>
      <summary>
        {title} ({indices.length})
      </summary>
      <p className="small">{tr.receiptNote}</p>
      {indices.length > size && (
        <nav className="row" aria-label={title}>
          <button
            type="button"
            className="secondary"
            disabled={start === 0}
            onClick={() => setStart(start - size)}
          >
            {tr.previousPage}
          </button>
          <span>
            {start + 1}–{start + page.length} / {indices.length}
          </span>
          <button
            type="button"
            className="secondary"
            disabled={start + size >= indices.length}
            onClick={() => setStart(start + size)}
          >
            {tr.nextPage}
          </button>
        </nav>
      )}
      <ol start={start + 1}>
        {page.map((index) => {
          const row = snapshot[index];
          if (!row) return null;
          return (
            <li key={row.id}>
              <bdi>{row.accountName}</bdi> · {row.displayDate} · <code>{row.importerId}</code>
              <div className="small">
                {tr.historySaved} · {row.upserted ?? tr.writeCountUnknown} ·{' '}
                {row.warningCount ? (
                  <a
                    href={'/import/warnings/' + encodeURIComponent(row.id)}
                    target="_blank"
                    rel="noopener"
                  >
                    {tr.savedWarnings(row.warningCount)}
                  </a>
                ) : (
                  <>{tr.historyWarnings} · 0</>
                )}
              </div>
              <WriteDetails details={row.writeDetails} lang={lang} />
              {row.hasConflictReport && (
                <div>
                  <ConflictDownload importId={row.id} lang={lang} />
                </div>
              )}
              <Link
                prefetch={false}
                target="_blank"
                rel="noopener"
                href={{ pathname: '/transactions', query: { importId: row.id } }}
                aria-label={tr.importTransactions + ' · ' + row.id}
              >
                {tr.importTransactions}
              </Link>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

export function IssueDownload({
  file,
  lang,
  filename,
  label,
}: {
  file: Blob;
  lang: Lang;
  filename: string;
  label: string;
}) {
  const tr = t(lang).importPage;
  const [failed, setFailed] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="secondary receipt-download"
        onClick={() => {
          try {
            downloadFile(filename, file);
            setFailed(false);
          } catch {
            setFailed(true);
          }
        }}
      >
        {label}
      </button>
      {failed && <p className="notice error">{tr.issueDownloadError}</p>}
    </div>
  );
}
