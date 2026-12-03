'use client';

import { useRef, useState } from 'react';
import type { ImportSummary } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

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
  const [warningsOnly, setWarningsOnly] = useState(false);
  const filtered = imports.filter(
    ({ receipt }) =>
      (!account || receipt.accountName === account) && (!warningsOnly || receipt.warningCount > 0),
  );

  function downloadReceipts() {
    const report = {
      format: 'svdt.import-history.v1',
      filters: { accountName: account || null, warningsOnly },
      imports: filtered.map(({ receipt }) => receipt),
    };
    const file = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'svdt-import-history.json';
    link.click();
    // Give the browser time to start reading the download before releasing its URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
              onChange={(event) => setAccount(event.target.value)}
            >
              <option value="">{tr.allAccounts}</option>
              {accounts.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="history-checkbox">
            <input
              type="checkbox"
              checked={warningsOnly}
              onChange={(event) => setWarningsOnly(event.target.checked)}
            />
            {tr.warningFilter}
          </label>
          {(account || warningsOnly) && (
            <button
              type="button"
              onClick={() => {
                setAccount('');
                setWarningsOnly(false);
                accountSelect.current?.focus();
              }}
            >
              {tr.clearFilters}
            </button>
          )}
        </div>
      )}
      <p className="muted small" role="status">
        {imports.length ? tr.matchingImports(filtered.length, imports.length) : tr.noHistory}
      </p>
      <button type="button" onClick={downloadReceipts}>
        {tr.downloadMatchingImports}
      </button>
      {filtered.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {[tr.historyDate, tr.account, tr.format, tr.historyRows, tr.historyWarnings].map(
                  (label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ receipt, displayDate }) => (
                <tr key={receipt.id}>
                  <td>{displayDate}</td>
                  <td>
                    <strong>{receipt.accountName}</strong>
                    <div className="small muted">{receipt.filename ?? '—'}</div>
                  </td>
                  <td>
                    <code>{receipt.importerId}</code>
                  </td>
                  <td className="num">{tr.imported(receipt.stats.imported)}</td>
                  <td className="num">
                    {receipt.warningCount ? (
                      <span className="badge warn">{receipt.warningCount}</span>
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
