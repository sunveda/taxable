'use client';

import { warningLinePattern, type WarningCode } from '@svdt/importers';
import { useEffect, useRef, useState } from 'react';
import type { locateImportIssues, previewWarningGroups } from '../../lib/preview-import';
import { t, type Lang } from '../../lib/i18n';

type Groups = ReturnType<typeof previewWarningGroups>;
type Count = { code: WarningCode; count: number };

// Each report contains only internal ASCII codes and numeric line positions.
// Split on CRLF after joining the tail of the previous slice.
async function scanReport(
  file: Blob,
  header: string,
  signal: AbortSignal,
  visit: (row: string) => void,
) {
  const step = 64 * 1024;
  let tail = '';
  if (!file.size) throw new Error('Missing report');
  for (let start = 0; start < file.size; start += step) {
    signal.throwIfAborted();
    const chunk = await file.slice(start, start + step).text();
    signal.throwIfAborted();
    const rows = (tail + chunk).split('\r\n');
    tail = rows.pop()!;
    if (!start && rows.shift() !== header) throw new Error('Missing report header');
    for (const row of rows) visit(row);
  }
  if (tail)
    throw new Error(
      header === 'issue,source_line' ? 'Incomplete warning list' : 'Incomplete repeat list',
    );
}

export async function countPreviewWarnings(
  groups: Groups,
  line: number | null,
  signal: AbortSignal,
) {
  const matches: Count[] = [];
  for (const { code, file, count } of groups) {
    const wanted = code + ',' + (line ?? '');
    let seen = 0,
      found = 0;
    await scanReport(file, 'issue,source_line', signal, (row) => {
      seen++;
      if (row === wanted) found++;
    });
    if (seen !== count) throw new Error('Incomplete warning list');
    if (found) matches.push({ code, count: found });
  }
  return matches;
}

type Repeats = Pick<
  ReturnType<typeof locateImportIssues>,
  'repeats' | 'conflicts' | 'repeatDetails'
>;
const pageSize = 5;
export async function tracePreviewRepeats(
  report: Repeats,
  line: number,
  differing: boolean,
  offset: number,
  signal: AbortSignal,
) {
  const file = report.repeatDetails;
  const labels = t('en').importPage.differenceNames;
  type Field = keyof typeof labels;
  const pairs: { line: number | null; first: number | null; fields: Field[] }[] = [];
  let seen = 0,
    changed = 0,
    total = 0;
  if (file) {
    await scanReport(file, 'source_line,first_id_line,changed_fields', signal, (row) => {
      const [repeat, first, codes, ...extra] = row.split(',');
      if (
        repeat === undefined ||
        first === undefined ||
        codes === undefined ||
        extra.length ||
        (repeat && !warningLinePattern.test(repeat)) ||
        (first && !warningLinePattern.test(first))
      )
        throw new Error('Invalid positions');
      const fields = codes ? codes.split('|') : [];
      if (
        !fields.every((code): code is Field => Object.hasOwn(labels, code)) ||
        (fields.length > 1 && new Set(fields).size !== fields.length)
      )
        throw new Error('Invalid fields');
      seen++;
      if (fields.length) changed++;
      if (differing && !fields.length) return;
      if (repeat !== String(line) && first !== String(line)) return;
      // A single candidate may point back to its own line. Count the pair once.
      if (total >= offset && pairs.length < pageSize)
        pairs.push({
          line: repeat ? Number(repeat) : null,
          first: first ? Number(first) : null,
          fields,
        });
      total++;
    });
  }
  if (seen !== report.repeats || changed !== report.conflicts)
    throw new Error('Incomplete repeat list');
  return { line, differing, total, offset, pairs };
}

type Props = { lang: Lang } & (
  { groups: Groups; report?: never } | { report: Repeats; groups?: never }
);

export function PreviewLineLookup({ groups, report, lang }: Props) {
  const tr = t(lang).importPage;
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<
    | 'invalid'
    | 'checking'
    | 'failed'
    | { line: number | null; matches: Count[] }
    | Awaited<ReturnType<typeof tracePreviewRepeats>>
  >();
  const output = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const source = report?.repeatDetails ?? groups;
  useEffect(() => () => active.current?.abort(), [source]);
  async function lookup(secondary: boolean, offset = 0) {
    const fileLevel = secondary && !report;
    active.current?.abort();
    const value = query.trim();
    if (!fileLevel && !warningLinePattern.test(value)) {
      setResult('invalid');
      return;
    }
    const line = fileLevel ? null : Number(value);
    const controller = new AbortController();
    active.current = controller;
    setResult('checking');
    try {
      const found = report
        ? await tracePreviewRepeats(report, Number(value), secondary, offset, controller.signal)
        : { line, matches: await countPreviewWarnings(groups, line, controller.signal) };
      if (!controller.signal.aborted) setResult(found);
    } catch {
      if (!controller.signal.aborted) setResult('failed');
    }
  }
  return (
    <details className="explain import-guide">
      <summary>{report ? tr.traceRepeatTitle : tr.findPreviewWarnings}</summary>
      <p className="small">{report ? tr.traceRepeatHint : tr.findPreviewHint}</p>
      <label>
        {tr.warningLine}
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={query}
          aria-invalid={result === 'invalid'}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (!event.nativeEvent.isComposing) void lookup(false);
            }
          }}
          onChange={(event) => {
            // The enclosing form clears its preview on edits to the upload inputs.
            event.stopPropagation();
            active.current?.abort();
            setQuery(event.currentTarget.value);
            setResult(undefined);
          }}
        />
      </label>
      <div className="row" style={{ marginBlock: 12 }}>
        <button type="button" className="secondary receipt-download" onClick={() => lookup(false)}>
          {report ? tr.traceRepeatAll : tr.findPreviewLine}
        </button>
        {(!report || report.conflicts > 0) && (
          <button type="button" className="secondary receipt-download" onClick={() => lookup(true)}>
            {report ? tr.traceRepeatDiffering : tr.findPreviewFile}
          </button>
        )}
      </div>
      <div role="status" ref={output} tabIndex={-1}>
        {result === 'invalid' && tr.invalidPreviewLine}
        {result === 'checking' && (report ? tr.traceRepeatChecking : tr.checkingPreviewLine)}
        {result === 'failed' && (report ? tr.traceRepeatFailed : tr.failedPreviewLine)}
        {typeof result === 'object' && 'pairs' in result && (
          <>
            <strong>
              {tr.line(result.line)} ·{' '}
              {result.differing ? tr.traceRepeatDiffering : tr.traceRepeatAll}
            </strong>
            {result.total === 0 ? (
              <p>{tr.traceRepeatNone}</p>
            ) : (
              <>
                <p>
                  {tr.traceRepeatRange(
                    result.offset + 1,
                    result.offset + result.pairs.length,
                    result.total,
                  )}
                </p>
                <ul>
                  {result.pairs.map(({ line, first, fields }, i) => (
                    <li key={i}>
                      <span>{tr.repeatPair(line, first)}</span>
                      <div>
                        {fields.length
                          ? tr.repeatChanges(
                              fields
                                .map((code) => tr.differenceNames[code])
                                .join(lang === 'ja' ? '、' : ', '),
                            )
                          : tr.repeatUnchanged}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        {typeof result === 'object' && 'matches' in result && (
          <>
            <strong>{tr.line(result.line)}</strong>
            {result.matches.length ? (
              <ul>
                {result.matches.map(({ code, count }) => (
                  <li key={code}>{tr.warningTypeCount(tr.warningTypeNames[code], count)}</li>
                ))}
              </ul>
            ) : (
              ' · ' + tr.emptyPreviewLine
            )}
          </>
        )}
      </div>
      {typeof result === 'object' && 'pairs' in result && result.total > pageSize && (
        <div className="row">
          <button
            type="button"
            className="secondary receipt-download"
            disabled={!result.offset}
            onClick={() => {
              output.current?.focus();
              void lookup(result.differing, result.offset - pageSize);
            }}
          >
            {tr.previousPage}
          </button>
          <button
            type="button"
            className="secondary receipt-download"
            disabled={result.offset + pageSize >= result.total}
            onClick={() => {
              output.current?.focus();
              void lookup(result.differing, result.offset + pageSize);
            }}
          >
            {tr.nextPage}
          </button>
        </div>
      )}
    </details>
  );
}
