'use client';

import Link from 'next/link';
import { readExchangeManifest, type ExchangeSource } from '../../lib/exchange-manifest';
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
  canCheck,
  lang,
}: {
  imports: {
    receipt: ImportSummary;
    displayDate: string;
    hasConflictReport: boolean;
    sha256?: string;
  }[];
  canCheck: boolean;
  accounts: string[];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const ja = lang === 'ja';
  const request = useRef(0);
  const [lookup, setLookup] = useState<
    'reading' | 'invalid' | { source: ExchangeSource; digest: string }
  >();
  const active = typeof lookup === 'object' ? lookup : null;
  const blocked = !!lookup && !active;
  const missing = active ? imports.filter((row) => !row.sha256).length : 0;

  function clearLookup() {
    ++request.current;
    setLookup(undefined);
    setPageIndex(0);
  }
  async function lookupCsv(file: File) {
    const id = ++request.current;
    setLookup('reading');
    setPageIndex(0);
    const report = await readExchangeManifest(file);
    if (id !== request.current) return;
    setLookup(report ? { source: report.source, digest: report.csv.sha256 } : 'invalid');
  }
  const accountSelect = useRef<HTMLSelectElement>(null);
  const [account, setAccount] = useState('');
  const [search, setSearch] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [noWritesOnly, setNoWritesOnly] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const { filtered, filters } = matchImportHistory(blocked ? [] : imports, {
    account,
    search,
    warningsOnly,
    conflictsOnly,
    noWritesOnly,
    ...(active && { csvSha256: active.digest }),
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
      {canCheck && imports.length > 0 && (
        <details>
          <summary>{ja ? 'チェックサムで取込履歴を探す' : 'Find imports by CSV checksum'}</summary>
          <p className="small">
            {ja
              ? 'Robinhood Crypto、bitFlyer、KrakenまたはCoinbase Advancedのプレビューで保存したチェックサムを選択してください。端末内で生成CSVのSHA-256と取込時の記録を照合します。他の絞り込みも適用されます。一致しても元のページや現在の台帳は確認できません。'
              : 'Choose a checksum file saved from the Robinhood Crypto, bitFlyer, Kraken or Coinbase Advanced preview. This device compares the generated CSV’s SHA-256 with past uploads. Other filters still apply. A match does not verify the original pages or the current ledger.'}
          </p>
          <label className="history-search">
            {ja ? '保存したチェックサム（JSON）' : 'Saved checksums (JSON)'}
            <input
              type="file"
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void lookupCsv(file);
              }}
            />
          </label>
        </details>
      )}
      <div role="status" aria-atomic="true">
        {lookup === 'reading' && (ja ? '照合中…' : 'Checking receipts…')}
        {lookup === 'invalid' &&
          (ja
            ? 'ファイルを読み取れません。保存したままのチェックサムを選び直すか、照合を解除してください。'
            : 'Could not read this file. Choose an unedited checksum download or clear the lookup.')}
        {active && (
          <p className="small">
            {active.source === 'robinhood-orders'
              ? 'Robinhood Crypto'
              : active.source === 'bitflyer-executions'
                ? 'bitFlyer'
                : active.source === 'kraken-ledgers'
                  ? 'Kraken'
                  : 'Coinbase Advanced'}
            {ja ? ' のCSVと一致する取込のみ表示中。' : ' CSV checksum filter applied.'}
            {missing > 0 &&
              (ja
                ? ' 全履歴のうち照合できない記録は' + missing + '件です。'
                : ' Across all accounts, the number of receipts without checksums is ' +
                  missing +
                  '.')}
          </p>
        )}
      </div>
      {lookup && (
        <button type="button" className="secondary" onClick={clearLookup}>
          {ja ? '照合を解除' : 'Clear checksum lookup'}
        </button>
      )}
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
          {(account || search || warningsOnly || noWritesOnly || conflictsOnly || lookup) && (
            <button
              type="button"
              onClick={() => {
                clearLookup();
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
      <p className="muted small" role="status" hidden={blocked}>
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
        <button
          type="button"
          className="receipt-download"
          disabled={blocked}
          onClick={downloadReceipts}
        >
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
