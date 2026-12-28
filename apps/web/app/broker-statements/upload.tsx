'use client';
import { UploadFileInput } from '../upload-file-input';
import { maxStatementBytes } from '../../lib/upload-limits';
import { useActionState, useEffect, useRef, useState } from 'react';
import type { StatementCheck } from '../../lib/preview-broker-statement';
import { downloadFile } from '../../lib/download-json';
import type { Lang } from '../../lib/i18n';
import { SubmitButton } from '../submit-button';
import { uploadStatement } from './actions';
import { brokerCopy } from './copy';

export function StatementUpload({
  lang,
  year,
  account,
}: {
  lang: Lang;
  year: number;
  account: string;
}) {
  const [retry, action, pending] = useActionState(uploadStatement, null);
  const active = useRef<Worker | null>(null);
  const [result, setResult] = useState<StatementCheck | 'checking'>();
  useEffect(
    () => () => {
      active.current?.terminate();
      active.current = null;
    },
    [],
  );
  function resetCheck() {
    active.current?.terminate();
    active.current = null;
    setResult(undefined);
  }
  function check(form: HTMLFormElement) {
    const data = new FormData(form);
    const file = data.get('file');
    try {
      const worker = new Worker(new URL('./statement.worker.ts', import.meta.url), {
        type: 'module',
      });
      active.current = worker;
      setResult('checking');
      function finish(value: StatementCheck) {
        if (active.current !== worker) return;
        worker.terminate();
        active.current = null;
        setResult(value);
      }
      worker.onmessage = ({ data }: MessageEvent<StatementCheck>) => finish(data);
      worker.onmessageerror = worker.onerror = () => finish({ ok: false, reason: 'failed' });
      worker.postMessage({
        file: file instanceof File ? file : null,
        year: Number(data.get('year')),
      });
    } catch {
      resetCheck();
      setResult({ ok: false, reason: 'failed' });
    }
  }
  const tr = brokerCopy(lang);
  return (
    <form
      action={action}
      className="stack"
      onChange={resetCheck}
      onReset={resetCheck}
      onSubmit={resetCheck}
    >
      <label>
        {tr.account}
        <input name="account" defaultValue={retry?.account ?? account} required maxLength={64} />
      </label>
      <label>
        {tr.year}
        <input
          name="year"
          type="number"
          min="2025"
          max="9999"
          defaultValue={retry?.year ?? year}
          required
        />
      </label>
      <label>
        {tr.file}
        <UploadFileInput
          accept=".csv,text/csv"
          tooLarge={tr.badFile}
          maxBytes={maxStatementBytes}
        />
      </label>
      <div>
        <button
          type="button"
          disabled={pending}
          className="secondary receipt-download"
          onClick={({ currentTarget }) => {
            if (result) resetCheck();
            else if (currentTarget.form) check(currentTarget.form);
          }}
        >
          {result === 'checking' ? tr.cancelPreview : result ? tr.clearPreview : tr.localPreview}
        </button>
        <p className="small muted">{tr.localNote}</p>
        <div role="status">
          {result === 'checking' ? (
            tr.checkingFile
          ) : result ? (
            <StatementCheckResult result={result} lang={lang} />
          ) : null}
        </div>
      </div>
      <div>
        <SubmitButton>{tr.save}</SubmitButton>
      </div>
      {retry && (
        <p role="alert" className="notice error">
          {retry.error} {tr.chooseFileAgain}
        </p>
      )}
    </form>
  );
}

export function StatementCheckResult({ result, lang }: { result: StatementCheck; lang: Lang }) {
  const tr = brokerCopy(lang);
  const [failed, setFailed] = useState(false);
  if (result.ok)
    return (
      <div className="notice ok">
        <strong>{tr.checkPassed}</strong>
        <ul>
          {(['sales', 'aggregates', 'missingBasis', 'zeroBasis', 'unknownCoverage'] as const).map(
            (key) => (
              <li key={key}>
                {tr.checkCounts[key]} · {result[key]}
              </li>
            ),
          )}
        </ul>
        <p className="small">{tr.checkScope}</p>
      </div>
    );
  if (result.reason === 'issues')
    return (
      <div className="notice warn" style={{ overflowWrap: 'anywhere' }}>
        <strong>{tr.issueCount(result.count)}</strong>
        <p className="small">{tr.issueNote}</p>
        <ul className="small">
          {result.examples.map(({ code, line }) => (
            <li key={line}>
              <strong>
                {tr.line} {line}
              </strong>{' '}
              · {tr.checkProblem[code]}
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="secondary receipt-download"
          onClick={() => {
            try {
              downloadFile('svdt-broker-statement-issues.csv', result.file);
              setFailed(false);
            } catch {
              setFailed(true);
            }
          }}
        >
          {tr.issueFile}
        </button>
        {failed && <p role="alert">{tr.issueDownloadError}</p>}
      </div>
    );
  return (
    <p className="notice error">
      {result.reason === 'structure' ? (
        <>
          {tr.line} {result.line} · {tr.checkProblem[result.code]}
        </>
      ) : (
        tr.checkFailure[result.reason]
      )}
    </p>
  );
}
