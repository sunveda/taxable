'use client';
import { indexLotHistory } from '@svdt/tax-engine/lot-history';
import { WorksheetHistory } from './lot-history';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { dateTime } from '../../../lib/format';
import { t, type Lang } from '../../../lib/i18n';
import { indexTransferMatches, SourceLinks } from '../../source-links';
import { DownloadReport } from '../../report/download-report';
import { brokerCopy } from '../copy';
import { reviewSales } from './actions';
import type { WorksheetReport } from './calculate';
import { matchesDrafts } from './draft-match';
import { draftBoxTotals } from '@svdt/importers/worksheet-schedules';
import { filterSales } from './sale-filters';
import { worksheetCopy } from './copy';

function ComparePair({
  previous,
  current,
  label,
}: {
  previous: string;
  current: string;
  label: string;
}) {
  return (
    <a
      href={`/broker-statements/${encodeURIComponent(previous)}/compare?other=${encodeURIComponent(current)}`}
      target="_blank"
      rel="noreferrer"
    >
      {label}
    </a>
  );
}

function ReplacementField({
  id,
  initial,
  knownIds,
  lang,
}: {
  id: string;
  initial: string;
  knownIds: Set<string>;
  lang: Lang;
}) {
  const tr = worksheetCopy(lang);
  const [value, setValue] = useState(initial);
  const current = value.trim().toLowerCase();
  return (
    <div>
      <label>
        <code>{id}</code> · {tr.replacedBy}
        <input
          list="statement-ids"
          name={'replacement:' + id}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          pattern="[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}"
        />
      </label>
      {current !== id && knownIds.has(current) && (
        <ComparePair previous={id} current={current} label={tr.comparePair} />
      )}
    </div>
  );
}

// React resets uncontrolled inputs when a form action resolves, including
// when the server returns an interruption. Keep each ID with its own lot.
function SaleId({ name, hidden }: { name: string | undefined; hidden: boolean }) {
  const [value, setValue] = useState('');
  return (
    <input
      name={name}
      disabled={hidden}
      maxLength={256}
      value={value}
      onChange={(e) => setValue(e.target.value)}
    />
  );
}

export function Review({ initial, lang }: { initial: WorksheetReport; lang: Lang }) {
  const [report, setReport] = useState(initial);
  const [legacyReplacements, setLegacyReplacements] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [interrupted, setInterrupted] = useState(false);
  const recovery = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState(new Set<string>());
  const [asset, setAsset] = useState('');
  const resultMenu = useRef<HTMLSelectElement>(null);
  const [resultFilter, setResultFilter] = useState('');
  const [transaction, setTransaction] = useState('');
  useEffect(() => {
    if (interrupted) recovery.current?.focus();
    else if (returning.current) {
      returning.current = false;
      resultMenu.current?.focus();
    }
  }, [interrupted]);
  function showSales(result = '', eventId = '') {
    setTransaction(eventId);
    setAsset('');
    setResultFilter(result);
  }
  // Keep the uncontrolled fields while inspecting corrections. A successful
  // recalculation starts a new review even when the same disposal IDs recur.
  const [revision, setRevision] = useState(0);
  const tr = worksheetCopy(lang);
  const broker = brokerCopy(lang);
  const labels = t(lang).report;
  const worksheet = report.unreportedSalesWorksheet;
  const account = worksheet.accountName;
  const disposals = new Map(report.disposals.map((d) => [d.id, d]));
  const replacements: Record<string, string> = worksheet.statementEvidence
    ? Object.fromEntries(
        worksheet.statementEvidence.flatMap((row) =>
          row.replacedBy ? [[row.id, row.replacedBy]] : [],
        ),
      )
    : legacyReplacements;
  const ids = [...worksheet.statementIds, ...Object.keys(replacements)].sort();
  const knownIds = new Set(ids);
  const evidence = new Map(worksheet.statementEvidence?.map((row) => [row.id, row]));
  const view = filterSales(
    worksheet.entries,
    disposals,
    selected,
    resultFilter,
    asset,
    transaction,
  );
  const transfers = indexTransferMatches(report.transferMatches ?? []);
  const history = useMemo(() => indexLotHistory(report.lots ?? []), [report.lots]);
  const totals = useMemo(() => draftBoxTotals(worksheet.entries), [worksheet.entries]);
  const finished = worksheet.entries.some((e) => e.status === 'draft');
  const refresh = '/broker-statements/unreported?account=' + encodeURIComponent(account);

  function submit(form: FormData) {
    if (pending || interrupted || (form.get('operation') === 'confirm' && !view.canConfirm)) return;
    start(async () => {
      try {
        const result = await reviewSales(account, form);
        if ('error' in result) {
          if (result.interrupted && !editing) setInterrupted(true);
          else setError(result.error);
          return;
        }
        if (
          !editing &&
          !matchesDrafts(worksheet, selected, result.report.unreportedSalesWorksheet)
        ) {
          setError(tr.mismatch);
          return;
        }
        if (editing && !result.report.unreportedSalesWorksheet.statementEvidence) {
          // API versions that return only current IDs do not echo the selected pairs.
          const next: Record<string, string> = {};
          for (const id of ids) {
            const current = String(form.get('replacement:' + id) ?? '')
              .trim()
              .toLowerCase();
            if (current) next[id] = current;
          }
          setLegacyReplacements(next);
        }
        setError('');
        setReport(result.report);
        setRevision((previous) => previous + 1);
        setSelected(new Set());
        showSales();
        setEditing(false);
      } catch (err) {
        if (!editing && err instanceof TypeError) setInterrupted(true);
        else setError(tr.unavailable);
      }
    });
  }
  if (error && !editing)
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
      {interrupted && (
        <section className="card">
          <p role="alert">{tr.interrupted}</p>
          <button
            ref={recovery}
            type="button"
            onClick={() => {
              showSales('selected');
              returning.current = true;
              setInterrupted(false);
            }}
          >
            {tr.returnToSales}
          </button>
          <p>
            <a href={refresh}>{tr.reload}</a>
          </p>
        </section>
      )}
      <section className="card" hidden={interrupted}>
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
                {evidence.has(id) && (
                  <>
                    {' '}
                    · SHA-256 <code>{evidence.get(id)?.sha256}</code>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>{tr.none}</p>
        )}
        {Object.keys(replacements).length > 0 && (
          <details>
            <summary>
              {tr.superseded} ({Object.keys(replacements).length})
            </summary>
            <ul>
              {Object.entries(replacements).map(([previous, current]) => (
                <li key={previous}>
                  <code>{previous}</code> → <code>{current}</code>{' '}
                  <ComparePair previous={previous} current={current} label={tr.comparePair} />
                </li>
              ))}
            </ul>
          </details>
        )}
        {ids.length > 1 && !editing && !finished && (
          <button type="button" disabled={pending} onClick={() => setEditing(true)}>
            {tr.edit}
          </button>
        )}
        {editing && (
          <form action={submit}>
            <fieldset disabled={pending}>
              <legend>{tr.correction}</legend>
              <p>{tr.recheck}</p>
              <input type="hidden" name="operation" value="corrections" />
              <datalist id="statement-ids">
                {ids.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
              {ids.map((id) => (
                <ReplacementField
                  key={id}
                  id={id}
                  initial={replacements[id] ?? ''}
                  knownIds={knownIds}
                  lang={lang}
                />
              ))}
              {error && <p role="alert">{error}</p>}
              <button>{tr.apply}</button>{' '}
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setEditing(false);
                }}
              >
                {tr.cancel}
              </button>
            </fieldset>
          </form>
        )}
      </section>
      <div hidden={editing || interrupted}>
        {totals && totals.length > 0 && (
          <section className="card" aria-labelledby="draft-totals">
            <h3 id="draft-totals">{tr.totals}</h3>
            <p className="small">{tr.totalsHint}</p>
            {totals.map((row) => (
              <div className="report-download" key={row.box} style={{ overflowWrap: 'anywhere' }}>
                <button
                  type="button"
                  className="secondary"
                  disabled={pending}
                  onClick={() => {
                    showSales('draft-' + row.box);
                    resultMenu.current?.focus();
                  }}
                >
                  {tr.boxRows(row.box, row.rows)}
                </button>
                <div>
                  {broker.proceeds} · {row.proceeds} USD
                </div>
                <div>
                  {broker.basis} · {row.costBasis} USD
                </div>
                <div>
                  <strong>
                    {broker.gain} · {row.gain} USD
                  </strong>
                </div>
              </div>
            ))}
          </section>
        )}
        <section className="card">
          <h3>
            {tr.review} ({worksheet.entries.length})
          </h3>
          {worksheet.entries.length === 0 && <p>{tr.noSales}</p>}
          {worksheet.entries.length > 0 && (
            <>
              <div className="row fix-filters">
                <label>
                  {broker.status}
                  <select
                    disabled={pending}
                    ref={resultMenu}
                    value={resultFilter}
                    onChange={(e) => setResultFilter(e.target.value)}
                  >
                    <option value="">
                      {broker.allRows} ({worksheet.entries.length})
                    </option>
                    {Array.from(view.counts, ([value, count]) => (
                      <option key={value} value={value}>
                        {tr[value]} ({count})
                      </option>
                    ))}
                    {totals?.map((row) => (
                      <option key={row.box} value={'draft-' + row.box}>
                        {tr.boxRows(row.box, row.rows)}
                      </option>
                    ))}
                    {(selected.size > 0 || resultFilter === 'selected') && (
                      <option value="selected">
                        {tr.checkedOnly} ({selected.size})
                      </option>
                    )}
                  </select>
                </label>
                <label>
                  {broker.asset}
                  <select
                    disabled={pending}
                    value={asset}
                    onChange={(e) => setAsset(e.target.value)}
                  >
                    <option value="">{tr.allAssets}</option>
                    {[...view.assets.keys()].sort().map((symbol) => (
                      <option key={symbol} value={symbol}>
                        {symbol} ({view.assets.get(symbol)})
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" disabled={pending} onClick={() => showSales()}>
                  {broker.resetFilters}
                </button>
              </div>
              <p role="status">
                {transaction && (
                  <>
                    {tr.transactionOnly} <code>{transaction}</code> ·{' '}
                  </>
                )}
                {tr.matching(view.visible.size, worksheet.entries.length, selected.size)}
              </p>
              {view.hidden > 0 && (
                <div className="notice">
                  <p role="alert">{tr.hiddenChecks(view.hidden)}</p>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => {
                      showSales('selected');
                      resultMenu.current?.focus();
                    }}
                  >
                    {tr.reviewChecked}
                  </button>
                </div>
              )}
            </>
          )}
          <form key={revision} action={submit}>
            <fieldset
              disabled={pending || editing || interrupted}
              style={{ border: 0, padding: 0, minWidth: 0 }}
            >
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
                const hidden = !view.visible.has(entry);
                const lots = d?.eventId ? (view.lots.get(d.eventId) ?? 0) : 0;
                return (
                  <section hidden={hidden} key={entry.disposalId} className="report-download">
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
                    {d?.eventId && (
                      <div className="small">
                        {tr.ledgerSource} ·{' '}
                        <SourceLinks
                          id={d.eventId}
                          match={transfers.byTransfer.get(d.eventId)}
                          newTab
                        />
                        {lots > 1 && !transaction && (
                          <div>
                            <button
                              type="button"
                              onClick={() => {
                                showSales('', d.eventId);
                                resultMenu.current?.focus();
                              }}
                            >
                              {tr.showLots(lots)}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {d && (
                      <p>
                        {tr.gross} {d.proceeds} USD · {broker.basis} {d.costBasis} USD
                      </p>
                    )}
                    {d && (
                      <WorksheetHistory
                        sale={d}
                        history={history}
                        transfers={transfers.byTransfer}
                        lang={lang}
                        timeZone={report.timeZone}
                      />
                    )}
                    <p>{entry.status === 'needs_review' ? tr[entry.reason] : tr[entry.status]}</p>
                    {entry.status === 'awaiting_confirmation' && !finished && (
                      <>
                        <label className="history-checkbox">
                          <input
                            type="checkbox"
                            name="confirm"
                            value={entry.reviewKey}
                            checked={selected.has(entry.reviewKey)}
                            disabled={hidden}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked;
                              if (!checked && resultFilter === 'selected')
                                resultMenu.current?.focus();
                              setSelected((previous) => {
                                const next = new Set(previous);
                                if (checked) next.add(entry.reviewKey);
                                else next.delete(entry.reviewKey);
                                return next;
                              });
                            }}
                          />
                          {tr.confirmRow}
                        </label>
                        <label>
                          {tr.saleId}
                          <SaleId
                            name={
                              selected.has(entry.reviewKey) ? 'sale:' + entry.reviewKey : undefined
                            }
                            hidden={hidden}
                          />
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
              {!finished && worksheet.entries.some((e) => e.status === 'awaiting_confirmation') && (
                <button disabled={!view.canConfirm}>{tr.submit}</button>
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
      </div>
    </>
  );
}
