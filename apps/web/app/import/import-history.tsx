'use client';

import { useRef, useState } from 'react';
import type { ImportSummary } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

export function ImportHistory({
  imports,
  accounts,
  lang,
}: {
  imports: (Pick<
    ImportSummary,
    'id' | 'accountName' | 'filename' | 'importerId' | 'warningCount'
  > & {
    displayDate: string;
    imported: number;
  })[];
  accounts: string[];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const accountSelect = useRef<HTMLSelectElement>(null);
  const [account, setAccount] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const filtered = imports.filter(
    (entry) =>
      (!account || entry.accountName === account) && (!warningsOnly || entry.warningCount > 0),
  );

  return (
    <>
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
      <p className="muted small" role="status">
        {tr.matchingImports(filtered.length, imports.length)}
      </p>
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
              {filtered.map((entry) => (
                <tr key={entry.id}>
                  <td>{entry.displayDate}</td>
                  <td>
                    <strong>{entry.accountName}</strong>
                    <div className="small muted">{entry.filename ?? '—'}</div>
                  </td>
                  <td>
                    <code>{entry.importerId}</code>
                  </td>
                  <td className="num">{tr.imported(entry.imported)}</td>
                  <td className="num">
                    {entry.warningCount ? (
                      <span className="badge warn">{entry.warningCount}</span>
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
