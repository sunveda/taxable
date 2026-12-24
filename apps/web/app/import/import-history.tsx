'use client';

import Link from 'next/link';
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
  imports: { receipt: ImportSummary; displayDate: string }[];
  accounts: string[];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const accountSelect = useRef<HTMLSelectElement>(null);
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [noWritesOnly, setNoWritesOnly] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const { filtered, filters } = matchImportHistory(imports, {
    account,
    search,
    warningsOnly,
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
          {(account || search || warningsOnly || noWritesOnly) && (
            <button
              type="button"
              onClick={() => {
                setPageIndex(0);
                setAccount('');
                setSearch('');
                setWarningsOnly(false);
                setNoWritesOnly(false);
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
          <table>
            <thead>
              <tr>
                {[
                  tr.historyDate,
                  tr.account,
                  tr.format,
                  tr.historyRows,
                  tr.historySaved,
                  tr.historyWarnings,
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ receipt, displayDate }) => (
                <tr key={receipt.id}>
                  <td>{displayDate}</td>
                  <td>
                    <Link
                      href={{ pathname: '/transactions', query: { account: receipt.accountName } }}
                      prefetch={false}
                      aria-label={tr.accountTransactions(receipt.accountName)}
                    >
                      {receipt.accountName}
                    </Link>
                    <div className="small muted">{receipt.filename ?? '—'}</div>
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
                  <td>
                    <code>{receipt.importerId}</code>
                  </td>
                  <td className="num">{receipt.stats.imported}</td>
                  <td className="num">{receipt.upserted ?? tr.writeCountUnknown}</td>
                  <td className="num">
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
