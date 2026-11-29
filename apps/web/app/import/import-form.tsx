'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { ColumnMapper, type SavedMapping } from './column-mapper';
import { mappedCsvId } from '@svdt/importers';
import { MAX_BYTES } from '../../lib/import-limits';
import { PreviewDetails } from './preview-result';
import type { PreviewReply, PreviewRequest } from './preview.worker';
import { importFile, type ImportState } from '../actions';
import { t, type Lang } from '../../lib/i18n';
import { SubmitButton } from '../submit-button';

export function ImportForm({
  lang,
  formats,
  accounts,
  savedMappings,
}: {
  lang: Lang;
  formats: { id: string; name: string; verified: boolean }[];
  accounts: string[];
  savedMappings: SavedMapping[];
}) {
  const tr = t(lang).importPage;
  const [state, action, saving] = useActionState<ImportState, FormData>(importFile, {
    status: 'idle',
  });
  const [showImportResult, setShowImportResult] = useState(true);
  const [format, setFormat] = useState('');
  const [source, setSource] = useState<{ file: File | null; version: number }>({
    file: null,
    version: 0,
  });
  const worker = useRef<Worker | null>(null);
  const [reply, setReply] = useState<PreviewReply | { error: 'noFile' | 'tooLarge' } | null>(null);
  const [reading, setReading] = useState(false);
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
  };
  useEffect(() => () => stop(), []);
  const clearPreview = () => {
    stop();
    setReply(null);
    setReading(false);
  };
  function inputsChanged() {
    clearPreview();
    setShowImportResult(false);
  }
  function showPreview(form: HTMLFormElement | null) {
    if (!form || !form.reportValidity()) return;
    inputsChanged();
    const fields = new FormData(form);
    const file = fields.get('file');
    if (!(file instanceof File) || !file.size) {
      setReply({ error: 'noFile' });
      return;
    }
    if (file.size > MAX_BYTES) {
      setReply({ error: 'tooLarge' });
      return;
    }
    const request: PreviewRequest = {
      file,
      accountId: String(fields.get('account')).trim(),
      importerId: String(fields.get('importerId') ?? ''),
      ...(format === mappedCsvId
        ? { columnMapping: JSON.parse(String(fields.get('columnMapping'))) }
        : {}),
    };
    try {
      const task = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' });
      worker.current = task;
      setReading(true);
      const finish = (result: PreviewReply) => {
        if (worker.current !== task) return;
        stop();
        setReply(result);
        setReading(false);
      };
      task.onmessage = (e: MessageEvent<PreviewReply>) => finish(e.data);
      task.onerror = () => finish({ error: 'previewError' });
      task.postMessage(request);
    } catch {
      clearPreview();
      setReply({ error: 'previewError' });
    }
  }
  return (
    <>
      <form
        action={action}
        className="stack"
        onChange={inputsChanged}
        onReset={() => {
          clearPreview();
          setFormat('');
          setSource((s) => ({ file: null, version: s.version + 1 }));
        }}
        onSubmit={() => {
          clearPreview();
          setShowImportResult(true);
        }}
      >
        <label>
          {tr.file}
          <input
            type="file"
            name="file"
            accept=".csv,.tsv,text/csv,text/tab-separated-values"
            required
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              setSource((s) => ({ file, version: s.version + 1 }));
            }}
          />
        </label>
        <label>
          {tr.account} <span className="hint">{tr.accountHint}</span>
          <input
            name="account"
            required
            pattern="[A-Za-z0-9._\-]{1,64}"
            list="accounts"
            autoComplete="off"
          />
          <datalist id="accounts">
            {accounts.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label>
          {tr.format}
          <select name="importerId" value={format} onChange={(e) => setFormat(e.target.value)}>
            <option value="">{tr.auto}</option>
            <option value={mappedCsvId}>{tr.customFormat}</option>
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.verified ? '' : ` (${tr.unverified})`}
              </option>
            ))}
          </select>
        </label>
        {format === mappedCsvId && (
          <ColumnMapper
            key={source.version}
            file={source.file}
            saved={savedMappings}
            lang={lang}
            onEdit={inputsChanged}
          />
        )}
        <p className="small muted">{tr.previewNote}</p>
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={reading || saving}
            onClick={(e) => showPreview(e.currentTarget.form)}
          >
            {tr.preview}
          </button>
          <SubmitButton pendingLabel={tr.submitting}>{tr.submit}</SubmitButton>
        </div>
      </form>

      <div aria-live="polite" aria-atomic="true">
        {reading && <p>{tr.previewBusy}</p>}
        {reply && 'data' in reply && <h2>{tr.previewTitle}</h2>}
      </div>
      {reply &&
        ('data' in reply ? (
          <PreviewDetails data={reply.data} lang={lang} />
        ) : (
          <p className="notice error" role="alert">
            {'line' in reply && reply.line ? <strong>{tr.line(reply.line)} · </strong> : null}
            {reply.error === 'previewError' ? tr.previewError : tr.errors[reply.error]}
          </p>
        ))}

      {showImportResult && !saving && state.status === 'error' ? (
        <p className="notice error" role="alert" style={{ marginTop: 16 }}>
          {state.line ? <strong>{tr.line(state.line)} · </strong> : null}
          {tr.errors[state.error]}
          {state.detail ? <span className="small"> ({state.detail})</span> : null}
        </p>
      ) : null}

      {showImportResult && !saving && state.status === 'done' ? (
        <div style={{ marginTop: 20 }} role="status">
          <h2>{tr.result}</h2>
          <p>
            <strong>{state.result.importer.name}</strong>{' '}
            {state.result.importer.status === 'verified' ? null : (
              <span className="badge warn">{tr.unverified}</span>
            )}
          </p>
          <p className="row">
            <span className="badge">{tr.rows(state.result.stats.rows)}</span>
            <span className="badge good">{tr.imported(state.result.stats.imported)}</span>
            <span className="badge">{tr.skipped(state.result.stats.skipped)}</span>
          </p>
          {state.result.importer.status === 'unverified' ? (
            <p className="notice warn small">{tr.unverifiedNote}</p>
          ) : null}
          {state.result.conflicts.length ? (
            <p className="notice warn small">{tr.conflicts(state.result.conflicts.length)}</p>
          ) : null}
          {state.result.warnings.length ? (
            <>
              <h3>{tr.warnings}</h3>
              <ul className="small">
                {state.result.warnings.slice(0, 50).map((w, i) => (
                  <li key={i}>
                    <strong>{tr.line(w.line)}</strong>: {w.message}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
