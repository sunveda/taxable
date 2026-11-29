'use client';

import { useActionState, useState } from 'react';
import type { ImportResult, ImportWarning } from '../../lib/api-types';
import { importFile, type ImportState } from '../actions';
import { sourceLabel, t, type Lang } from '../../lib/i18n';
import { SubmitButton } from '../submit-button';
import { WARNINGS_PER_PAGE, WarningRows } from './warning-rows';

export function ImportForm({
  lang,
  formats,
  accounts,
}: {
  lang: Lang;
  formats: { id: string; name: string; verified: boolean }[];
  accounts: string[];
}) {
  const tr = t(lang).importPage;
  const [state, action] = useActionState<ImportState, FormData>(importFile, { status: 'idle' });
  return (
    <>
      <form action={action} className="stack">
        <label>
          {tr.file}
          <input type="file" name="file" accept=".csv,text/csv" required />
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
          <select name="importerId" defaultValue="">
            <option value="">{tr.auto}</option>
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
                {f.verified ? '' : ` (${tr.unverified})`}
              </option>
            ))}
          </select>
        </label>
        <div>
          <SubmitButton pendingLabel={tr.submitting}>{tr.submit}</SubmitButton>
        </div>
      </form>

      {state.status === 'error' ? (
        <p className="notice error" role="alert" style={{ marginTop: 16 }}>
          {state.line ? <strong>{tr.line(state.line)} · </strong> : null}
          {tr.errors[state.error]}{' '}
          {state.error === 'bitcoinConflict' && (
            <a href="#bitcoin-comparison">
              {lang === 'ja' ? 'スナップショットを比較' : 'Compare snapshots'}
            </a>
          )}
          {state.detail ? <span className="small"> ({state.detail})</span> : null}
        </p>
      ) : null}

      {state.status === 'done' ? (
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
            <span className="badge">{tr.imported(state.result.stats.imported)}</span>
            <span className="badge">{tr.skipped(state.result.stats.skipped)}</span>
            <span className="badge good">{tr.ledgerSaved(state.result.upserted)}</span>
          </p>
          {state.result.importer.status === 'unverified' ? (
            <p className="notice warn small">{tr.unverifiedNote}</p>
          ) : null}
          {state.result.conflicts.length ? (
            <ConflictList key={state.result.importId} result={state.result} lang={lang} />
          ) : null}
          {state.result.warnings.length ? (
            <WarningList key={state.result.importId} warnings={state.result.warnings} lang={lang} />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ConflictList({ result, lang }: { result: ImportResult; lang: Lang }) {
  const tr = t(lang).importPage;
  const [limit, setLimit] = useState(50);
  return (
    <details className="notice warn small">
      <summary>{tr.conflicts(result.conflicts.length)}</summary>
      <ul>
        {result.conflicts.slice(0, limit).map((id, i) => {
          const detail = result.conflictDetails?.[i];
          return (
            <li key={i}>
              <code>{id}</code>
              {detail && (
                <>
                  {' '}
                  · {tr[detail.reason]}
                  {detail.sourceRef && <> · {sourceLabel(detail.sourceRef, lang)}</>}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {limit < result.conflicts.length && (
        <button type="button" className="secondary" onClick={() => setLimit(limit + 50)}>
          {tr.moreConflicts}
        </button>
      )}
    </details>
  );
}

function WarningList({ warnings, lang }: { warnings: ImportWarning[]; lang: Lang }) {
  const tr = t(lang).importPage;
  const [page, setPage] = useState(0);
  const start = page * WARNINGS_PER_PAGE;
  const end = Math.min(start + WARNINGS_PER_PAGE, warnings.length);
  return (
    <>
      <h3>{tr.warnings}</h3>
      {warnings.length > WARNINGS_PER_PAGE && (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {tr.previousWarnings}
          </button>
          <span>{tr.warningRange(start + 1, end, warnings.length)}</span>
          <button
            type="button"
            className="secondary"
            disabled={end === warnings.length}
            onClick={() => setPage(page + 1)}
          >
            {tr.nextWarnings}
          </button>
        </div>
      )}
      <WarningRows warnings={warnings.slice(start, end)} lang={lang} />
    </>
  );
}
