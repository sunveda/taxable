'use client';

import Link from 'next/link';
import { WriteDetails, ConflictDownload } from './write-details';
import { useRef, useState } from 'react';
import { matchImportHistory } from '../../lib/import-history';
import { downloadJson } from '../../lib/download-json';
import type { ImportSummary } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

const pageSize = 25;

export function ImportHistory({
  imports,
  accounts,
  lang,
}: {
  imports: { receipt: ImportSummary; displayDate: string; hasConflictReport: boolean }[];
  accounts: string[];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const accountSelect = useRef<HTMLSelectElement>(null);
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [noWritesOnly, setNoWritesOnly] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const { filtered, filters } = matchImportHistory(imports, {
    account,
    search,
    warningsOnly,
    conflictsOnly,
    noWritesOnly,
  });

  // A refreshed history can have fewer matching rows than the previous one.
  const pageCount = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.min(pageIndex, Math.max(0, pageCount - 1));
  const start = currentPage * pageSize;
  const visible = filtered.slice(start, start + pageSize);

  function downloadReceipts() {
    const report = {
      format: 'svdt.import-history.v1',
      filters,
      imports: filtered.map(({ receipt }) => receipt),
    };
    downloadJson('svdt-import-history.json', report);
  }

  return (
    <>
      {imports.length > 0 && (
        <div className="row">
          <label>
            {tr.historyAccount}
            <select
              ref={accountSelect}
              value={account}
              onChange={(event) => {
                setAccount(event.target.value);
                setPageIndex(0);
              }}
            >
              <option value="">{tr.allAccounts}</option>
              {accounts.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="history-search">
            {tr.historySearch}
            <input
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPageIndex(0);
              }}
            />
          </label>
          <label className="history-checkbox">
            <input
              type="checkbox"
              checked={warningsOnly}
              onChange={(event) => {
                setWarningsOnly(event.target.checked);
                setPageIndex(0);
              }}
            />
            {tr.warningFilter}
          </label>
          <label className="history-checkbox">
            <input
              type="checkbox"
              checked={noWritesOnly}
              onChange={(event) => {
                setNoWritesOnly(event.target.checked);
                setPageIndex(0);
              }}
            />
            {tr.noWritesFilter}
          </label>
          <label className="history-checkbox">
            <input
              type="checkbox"
              checked={conflictsOnly}
              onChange={(event) => {
                setConflictsOnly(event.target.checked);
                setPageIndex(0);
              }}
            />
            {tr.conflictFilter}
          </label>
          {(account || search || warningsOnly || noWritesOnly || conflictsOnly) && (
            <button
              type="button"
              onClick={() => {
                setPageIndex(0);
                setAccount('');
                setSearch('');
                setWarningsOnly(false);
                setNoWritesOnly(false);
                setConflictsOnly(false);
                accountSelect.current?.focus();
              }}
            >
              {tr.clearFilters}
            </button>
          )}
        </div>
      )}
      <p className="muted small" role="status">
        {pageCount > 1
          ? tr.historyRange(start + 1, start + visible.length, filtered.length, imports.length)
          : imports.length
            ? tr.matchingImports(filtered.length, imports.length)
            : tr.noHistory}
      </p>
      <div className="row">
        {pageCount > 1 && (
          <nav className="row" aria-label={tr.historyPages}>
            <button
              type="button"
              disabled={currentPage === 0}
              onClick={() => setPageIndex(currentPage - 1)}
            >
              {tr.previousPage}
            </button>
            <button
              type="button"
              disabled={currentPage + 1 === pageCount}
              onClick={() => setPageIndex(currentPage + 1)}
            >
              {tr.nextPage}
            </button>
          </nav>
        )}
        <button type="button" className="receipt-download" onClick={downloadReceipts}>
          {tr.downloadMatchingImports}
        </button>
      </div>
      {filtered.length > 0 && (
        <div className="table-wrap">
          <table className="import-receipts" role="table" aria-labelledby="history">
            <thead role="rowgroup">
              <tr role="row">
                {[
                  tr.historyDate,
                  tr.account,
                  tr.format,
                  tr.historyRows,
                  tr.historySaved,
                  tr.historyWarnings,
                ].map((label) => (
                  <th role="columnheader" key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {visible.map(({ receipt, displayDate, hasConflictReport }) => (
                <tr key={receipt.id} role="row">
                  <td role="cell">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.historyDate}
                    </span>
                    {displayDate}
                  </td>
                  <td role="cell">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.account}
                    </span>
                    <Link
                      href={{ pathname: '/transactions', query: { account: receipt.accountName } }}
                      prefetch={false}
                      aria-label={tr.accountTransactions(receipt.accountName)}
                    >
                      {receipt.accountName}
                    </Link>
                    <div className="small muted">{receipt.filename ?? '—'}</div>
                    <WriteDetails details={receipt.writeDetails} lang={lang} />
                    {hasConflictReport && (
                      <div>
                        <ConflictDownload importId={receipt.id} lang={lang} />
                      </div>
                    )}
                    <Link
                      className="small"
                      href={{ pathname: '/transactions', query: { importId: receipt.id } }}
                      prefetch={false}
                      aria-label={tr.importTransactions + ' · ' + receipt.id}
                    >
                      {tr.importTransactions}
                    </Link>
                    <details className="small">
                      <summary>{tr.historyId}</summary>
                      <code>{receipt.id}</code>
                    </details>
                  </td>
                  <td role="cell">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.format}
                    </span>
                    <code>{receipt.importerId}</code>
                  </td>
                  <td role="cell" className="num">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.historyRows}
                    </span>
                    {receipt.stats.imported}
                  </td>
                  <td role="cell" className="num">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.historySaved}
                    </span>
                    {receipt.upserted ?? tr.writeCountUnknown}
                  </td>
                  <td role="cell" className="num">
                    <span className="receipt-label" aria-hidden="true">
                      {tr.historyWarnings}
                    </span>
                    {receipt.warningCount ? (
                      <a
                        className="badge warn"
                        href={`/import/warnings/${encodeURIComponent(receipt.id)}`}
                        target="_blank"
                        rel="noopener"
                      >
                        {tr.savedWarnings(receipt.warningCount)}
                      </a>
                    ) : (
                      '0'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
