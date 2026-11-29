'use client';
import { useEffect, useRef, useState } from 'react';
import type { Lang } from '../../../lib/i18n';
import { reviewCopy } from './copy';
import { pageSize, type WorkerReply, type WorkerRequest, type Filter } from './review';

type Result = Extract<WorkerReply, { type: 'verified' | 'compared' }>;
type Page = Extract<WorkerReply, { type: 'page' }>;
type Failure = Extract<WorkerReply, { type: 'error' }>;

export function ReportReview({ lang }: { lang: Lang }) {
  const tr = reviewCopy(lang);
  const revisedFile = useRef<HTMLInputElement | null>(null);
  const worker = useRef<Worker | null>(null);
  const download = useRef<string | null>(null);
  const [first, setFirst] = useState<File | null>(null);
  const [second, setSecond] = useState<File | null>(null);
  const [firstId, setFirstId] = useState('');
  const [secondId, setSecondId] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  function stop() {
    worker.current?.terminate();
    worker.current = null;
    if (download.current) URL.revokeObjectURL(download.current);
    download.current = null;
  }
  useEffect(() => () => stop(), []);
  function reset() {
    stop();
    setResult(null);
    setPage(null);
    setFailure(null);
    setBusy(false);
  }
  function post(request: WorkerRequest) {
    worker.current?.postMessage(request);
  }
  function start() {
    if (!first) return;
    reset();
    try {
      const task = new Worker(new URL('./review.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setBusy(true);
      task.onmessage = (event: MessageEvent<WorkerReply>) => {
        if (worker.current !== task) return;
        const message = event.data;
        switch (message.type) {
          case 'error':
            reset();
            setFailure(message);
            break;
          case 'verified':
            setResult(message);
            setBusy(false);
            stop();
            break;
          case 'compared':
            setResult(message);
            setBusy(false);
            break;
          case 'page':
            setPage(message);
            break;
          case 'export': {
            if (download.current) URL.revokeObjectURL(download.current);
            download.current = URL.createObjectURL(message.blob);
            const link = document.createElement('a');
            link.href = download.current;
            link.download = 'svdt-report-comparison.json';
            link.click();
            break;
          }
        }
      };
      task.onerror = () => {
        if (worker.current === task) {
          reset();
          setFailure({ type: 'error', file: null, code: 'failed' });
        }
      };
      post({ type: 'review', first, firstId, second, secondId });
    } catch {
      reset();
      setFailure({ type: 'error', file: null, code: 'failed' });
    }
  }
  const count =
    result?.type === 'compared' && page
      ? page.filter === 'summary'
        ? result.summaryCount
        : result.count
      : 0;
  return (
    <>
      <section className="card stack">
        {(['first', 'second'] as const).map((slot) => {
          const isFirst = slot === 'first';
          return (
            <fieldset key={slot} className="stack">
              <legend>{isFirst ? tr.first : tr.second}</legend>
              <input
                aria-label={isFirst ? tr.first : tr.second}
                ref={isFirst ? undefined : revisedFile}
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  reset();
                  const file = e.target.files?.[0] ?? null;
                  if (isFirst) {
                    setFirst(file);
                    setFirstId('');
                  } else {
                    setSecond(file);
                    setSecondId('');
                  }
                }}
              />
              {!isFirst && second && (
                <div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      reset();
                      if (revisedFile.current) revisedFile.current.value = '';
                      setSecond(null);
                      setSecondId('');
                    }}
                  >
                    {tr.remove}
                  </button>
                </div>
              )}
              <label>
                {tr.id}
                <input
                  disabled={!(isFirst ? first : second)}
                  autoComplete="off"
                  spellCheck={false}
                  value={isFirst ? firstId : secondId}
                  onChange={(e) => {
                    reset();
                    (isFirst ? setFirstId : setSecondId)(e.target.value);
                  }}
                />
              </label>
            </fieldset>
          );
        })}
        <div>
          <button type="button" disabled={!first || busy} onClick={start}>
            {second ? tr.compare : tr.verify}
          </button>
        </div>
        {failure && (
          <p role="alert">
            {failure.file && <strong>{failure.file === 'first' ? tr.first : tr.after} · </strong>}
            {tr.errors[failure.code]}
          </p>
        )}
      </section>
      <div aria-live="polite" aria-atomic="true">
        {busy && <p>{tr.busy}</p>}
        {result && <h2>{result.type === 'verified' ? tr.verified : tr.compared}</h2>}
      </div>
      {result && (
        <section className="card report-download">
          <p>
            {tr.before} · <code>{result.before}</code>
          </p>
          {result.type === 'compared' && (
            <>
              <p>
                {tr.after} · <code>{result.after}</code>
              </p>
              <h3>{tr.inputs}</h3>
              {result.changedInputs.length ? (
                <ul>
                  {result.changedInputs.map((name) => (
                    <li key={name}>{tr.categories[name]}</li>
                  ))}
                </ul>
              ) : (
                <p>{tr.unchanged}</p>
              )}
              <h3>
                {tr.output} ({result.count})
              </h3>
              {!result.count && <p>{tr.sameOutput}</p>}
              {!!result.count && page && (
                <>
                  <label>
                    {tr.filter}
                    <select
                      value={page.filter}
                      onChange={(e) =>
                        post({ type: 'page', filter: e.target.value as Filter, page: 0 })
                      }
                    >
                      <option value="all">
                        {tr.all} ({result.count})
                      </option>
                      <option value="summary">
                        {tr.summary} ({result.summaryCount})
                      </option>
                    </select>
                  </label>
                  {count === 0 ? (
                    <p>{tr.noneSummary}</p>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            {[tr.path, tr.change, tr.before, tr.after].map((label) => (
                              <th key={label} scope="col">
                                {label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {page.rows.map((row) => (
                            <tr key={row.path}>
                              <td>
                                <code>{row.path}</code>
                              </td>
                              <td>{tr[row.change]}</td>
                              <td>
                                <code>{row.before ?? '—'}</code>
                              </td>
                              <td>
                                <code>{row.after ?? '—'}</code>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {count > pageSize && (
                    <p className="row">
                      <button
                        type="button"
                        disabled={page.page === 0}
                        onClick={() =>
                          post({ type: 'page', filter: page.filter, page: page.page - 1 })
                        }
                      >
                        {tr.previous}
                      </button>
                      {tr.page} {page.page + 1} / {Math.ceil(count / pageSize)}
                      <button
                        type="button"
                        disabled={(page.page + 1) * pageSize >= count}
                        onClick={() =>
                          post({ type: 'page', filter: page.filter, page: page.page + 1 })
                        }
                      >
                        {tr.next}
                      </button>
                    </p>
                  )}
                </>
              )}
              <button type="button" onClick={() => post({ type: 'export' })}>
                {tr.export}
              </button>
            </>
          )}
        </section>
      )}
    </>
  );
}
