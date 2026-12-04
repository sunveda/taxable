'use client';

import Link from 'next/link';
import { useActionState, useMemo, useState } from 'react';
import type { ImportWarning } from '../../lib/api-types';
import { importFile, type ImportState } from '../actions';
import { t, type Lang } from '../../lib/i18n';
import { SubmitButton } from '../submit-button';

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
          {tr.errors[state.error]}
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
            <span className="badge good">{tr.imported(state.result.stats.imported)}</span>
            <span className="badge">{tr.skipped(state.result.stats.skipped)}</span>
          </p>
          <p>
            <Link
              href={{ pathname: '/transactions', query: { account: state.account } }}
              prefetch={false}
            >
              {tr.accountTransactions(state.account)}
            </Link>
          </p>
          {state.result.importer.status === 'unverified' ? (
            <p className="notice warn small">{tr.unverifiedNote}</p>
          ) : null}
          {state.result.supersededWithdrawalFees > 0 ? (
            <p>{tr.supersededWithdrawalFees(state.result.supersededWithdrawalFees)}</p>
          ) : null}
          {state.result.conflicts.length ? (
            <p className="notice warn small">{tr.conflicts(state.result.conflicts.length)}</p>
          ) : null}
          {state.result.warnings.length ? (
            <WarningList
              key={state.result.importId}
              warnings={state.result.warnings}
              account={state.account}
              lang={lang}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
}

const WARNINGS_PER_PAGE = 50;

function WarningList({
  warnings,
  account,
  lang,
}: {
  warnings: ImportWarning[];
  account: string;
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const [page, setPage] = useState(0);
  const [onlyEarlierEntries, setOnlyEarlierEntries] = useState(false);
  const linkedWarnings = useMemo(
    () => warnings.filter((warning) => warning.previousEventIds?.length),
    [warnings],
  );
  const visibleWarnings = onlyEarlierEntries ? linkedWarnings : warnings;
  const start = page * WARNINGS_PER_PAGE;
  const end = Math.min(start + WARNINGS_PER_PAGE, visibleWarnings.length);
  return (
    <>
      <h3>{tr.warnings}</h3>
      {linkedWarnings.length > 0 && linkedWarnings.length < warnings.length && (
        <label className="row">
          <input
            type="checkbox"
            checked={onlyEarlierEntries}
            onChange={(event) => {
              setOnlyEarlierEntries(event.target.checked);
              setPage(0);
            }}
          />
          {tr.onlyEarlierEntryWarnings(linkedWarnings.length)}
        </label>
      )}
      {visibleWarnings.length > WARNINGS_PER_PAGE && (
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {tr.previousWarnings}
          </button>
          <span>{tr.warningRange(start + 1, end, visibleWarnings.length)}</span>
          <button
            type="button"
            className="secondary"
            disabled={end === visibleWarnings.length}
            onClick={() => setPage(page + 1)}
          >
            {tr.nextWarnings}
          </button>
        </div>
      )}
      <ul className="small">
        {visibleWarnings.slice(start, end).map((warning, i) => (
          <li key={start + i}>
            <strong>{tr.line(warning.line)}</strong> · <code>{warning.code}</code> ·{' '}
            {warning.message}
            {warning.previousEventIds?.map((eventId) => (
              <div key={eventId}>
                <Link
                  prefetch={false}
                  style={{ overflowWrap: 'anywhere' }}
                  href={{ pathname: '/transactions', query: { account, eventId } }}
                >
                  {tr.previousEntry(eventId)}
                </Link>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}
