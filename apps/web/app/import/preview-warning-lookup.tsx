'use client';

import { warningLinePattern, type WarningCode } from '@svdt/importers';
import { useEffect, useRef, useState } from 'react';
import type { previewWarningGroups } from '../../lib/preview-import';
import { t, type Lang } from '../../lib/i18n';

type Groups = ReturnType<typeof previewWarningGroups>;
type Count = { code: WarningCode; count: number };

// These blobs contain only ASCII codes and line positions from savedWarningCsv.
// Read a bounded slice at a time, including records split across slice boundaries.
export async function countPreviewWarnings(
  groups: Groups,
  line: number | null,
  signal: AbortSignal,
) {
  const matches: Count[] = [];
  const step = 64 * 1024;
  for (const { code, file, count } of groups) {
    const wanted = code + ',' + (line ?? '');
    let tail = '',
      seen = 0,
      found = 0;
    for (let start = 0; start < file.size; start += step) {
      signal.throwIfAborted();
      const chunk = await file.slice(start, start + step).text();
      signal.throwIfAborted();
      const rows = (tail + chunk).split('\r\n');
      tail = rows.pop()!;
      if (!start && rows.shift() !== 'issue,source_line') throw new Error('Missing warning header');
      seen += rows.length;
      for (const row of rows) if (row === wanted) found++;
    }
    if (tail || seen !== count) throw new Error('Incomplete warning list');
    if (found) matches.push({ code, count: found });
  }
  return matches;
}

export function PreviewWarningLookup({ groups, lang }: { groups: Groups; lang: Lang }) {
  const tr = t(lang).importPage;
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<
    'invalid' | 'checking' | 'failed' | { line: number | null; matches: Count[] }
  >();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), [groups]);
  async function lookup(fileLevel: boolean) {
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
      const matches = await countPreviewWarnings(groups, line, controller.signal);
      if (!controller.signal.aborted) setResult({ line, matches });
    } catch {
      if (!controller.signal.aborted) setResult('failed');
    }
  }
  return (
    <details className="explain import-guide">
      <summary>{tr.findPreviewWarnings}</summary>
      <p className="small">{tr.findPreviewHint}</p>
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
          {tr.findPreviewLine}
        </button>
        <button type="button" className="secondary receipt-download" onClick={() => lookup(true)}>
          {tr.findPreviewFile}
        </button>
      </div>
      <div role="status">
        {result === 'invalid' && tr.invalidPreviewLine}
        {result === 'checking' && tr.checkingPreviewLine}
        {result === 'failed' && tr.failedPreviewLine}
        {typeof result === 'object' && (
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
    </details>
  );
}
