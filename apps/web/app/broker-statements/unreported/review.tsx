'use client';
import { useState, useTransition } from 'react';
import { dateTime } from '../../../lib/format';
import { t, type Lang } from '../../../lib/i18n';
import { DownloadReport } from '../../report/download-report';
import { brokerCopy } from '../copy';
import { reviewSales } from './actions';
import type { WorksheetReport } from './calculate';
import { worksheetCopy } from './copy';

export function Review({ initial, lang }: { initial: WorksheetReport; lang: Lang }) {
  const [report, setReport] = useState(initial);
  const [replacements, setReplacements] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState(0);
  const tr = worksheetCopy(lang);
  const broker = brokerCopy(lang);
  const labels = t(lang).report;
  const worksheet = report.unreportedSalesWorksheet;
  const account = worksheet.accountName;
  const disposals = new Map(report.disposals.map((d) => [d.id, d]));
  const ids = [...worksheet.statementIds, ...Object.keys(replacements)].sort();
  const finished = worksheet.entries.some((e) => e.status === 'draft');
  const refresh = '/broker-statements/unreported?account=' + encodeURIComponent(account);

  function submit(form: FormData) {
    start(async () => {
      try {
        const result = await reviewSales(account, form);
        if ('error' in result) {
          setError(result.error);
          return;
        }
        if (editing) {
          const next: Record<string, string> = {};
          for (const id of ids) {
            const current = String(form.get('replacement:' + id) ?? '')
              .trim()
              .toLowerCase();
            if (current) next[id] = current;
          }
          setReplacements(next);
        }
        setReport(result.report);
        setSelected(0);
        setEditing(false);
      } catch {
        setError(tr.unavailable);
      }
    });
  }
  if (error)
    return (
      <section className="card">
        <p role="alert">{error}</p>
        <a href={refresh}>{tr.reload}</a>
      </section>
    );
  return (
    <>
      <h2>{account} · 2025 · USD</h2>
      <p>{report.timeZone}</p>
      <section className="card">
        <h3>
          {tr.statements} ({worksheet.statementIds.length})
        </h3>
        {worksheet.statementIds.length ? (
          <ul>
            {worksheet.statementIds.map((id) => (
              <li key={id}>
                <a
                  href={'/broker-statements/' + encodeURIComponent(id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code>{id}</code>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p>{tr.none}</p>
        )}
        {ids.length > 1 && !editing && !finished && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setSelected(0);
              setEditing(true);
            }}
          >
            {tr.edit}
          </button>
        )}
        {editing && (
          <form action={submit}>
            <fieldset disabled={pending}>
              <legend>{tr.correction}</legend>
              <input type="hidden" name="operation" value="corrections" />
              <datalist id="statement-ids">
                {ids.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
              {ids.map((id) => (
                <label key={id}>
                  <code>{id}</code> · {tr.replacedBy}
                  <input
                    list="statement-ids"
                    pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
                    name={'replacement:' + id}
                    defaultValue={replacements[id] ?? ''}
                  />
                </label>
              ))}
              <button>{tr.apply}</button>{' '}
              <button type="button" onClick={() => setEditing(false)}>
                {tr.cancel}
              </button>
            </fieldset>
          </form>
        )}
      </section>
      {!editing && (
        <>
          <section className="card">
            <h3>
              {tr.review} ({worksheet.entries.length})
            </h3>
            {worksheet.entries.length === 0 && <p>{tr.noSales}</p>}
            <form action={submit}>
              <fieldset disabled={pending} style={{ border: 0, padding: 0, minWidth: 0 }}>
                <input type="hidden" name="operation" value="confirm" />
                {Object.entries(replacements).map(([previous, current]) => (
                  <input
                    key={previous}
                    type="hidden"
                    name={'replacement:' + previous}
                    value={current}
                  />
                ))}
                {worksheet.entries.map((entry) => {
                  const d = disposals.get(entry.disposalId);
                  return (
                    <section key={entry.disposalId} className="report-download">
                      <h4>
                        {d
                          ? d.quantity +
                            ' ' +
                            d.asset +
                            ' · ' +
                            dateTime(d.disposedAt, lang, report.timeZone)
                          : entry.disposalId}
                      </h4>
                      <p className="small">
                        <code>{entry.disposalId}</code>
                      </p>
                      {d && (
                        <p>
                          {tr.gross} {d.proceeds} USD · {broker.basis} {d.costBasis} USD
                        </p>
                      )}
                      <p>{entry.status === 'needs_review' ? tr[entry.reason] : tr[entry.status]}</p>
                      {entry.status === 'awaiting_confirmation' && !finished && (
                        <>
                          <label>
                            <input
                              type="checkbox"
                              name="confirm"
                              value={entry.reviewKey}
                              onChange={(e) => {
                                const delta = e.currentTarget.checked ? 1 : -1;
                                setSelected((n) => n + delta);
                              }}
                            />
                            {tr.confirmRow}
                          </label>
                          <label>
                            {tr.saleId}
                            <input name={'sale:' + entry.reviewKey} maxLength={256} />
                          </label>
                        </>
                      )}
                      {entry.status === 'draft' && (
                        <dl>
                          {[
                            [broker.box, entry.columns.box],
                            [broker.description, entry.columns.description],
                            [broker.acquired, entry.columns.dateAcquired],
                            [broker.sold, entry.columns.dateSold],
                            [broker.proceeds, entry.columns.proceeds],
                            [broker.basis, entry.columns.costBasis],
                            [broker.gain, entry.columns.gain],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <dt>{label}</dt>
                              <dd>{value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </section>
                  );
                })}
                {!finished &&
                  worksheet.entries.some((e) => e.status === 'awaiting_confirmation') && (
                    <button disabled={!selected}>{tr.submit}</button>
                  )}
              </fieldset>
            </form>
          </section>
          <p>{tr.requestOnly}</p>
          <DownloadReport
            json={JSON.stringify(report)}
            filename={'svdt-us-2025-' + (report.provenance?.reportId ?? account) + '.json'}
            demo={false}
            label={labels.download}
            packageLabel={labels.accountantPackage}
            packageError={labels.packageError}
          />
          {finished && (
            <p>
              <a href={refresh}>{tr.reload}</a>
            </p>
          )}
        </>
      )}
    </>
  );
}
