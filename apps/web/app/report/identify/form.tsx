'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dateTime, money, qty } from '../../../lib/format';
import { t, type Lang } from '../../../lib/i18n';
import { DownloadReport } from '../download-report';
import { reviewLots } from './actions';
import { copy } from './copy';
import { basisChanges, splitBalance, type lotOptions } from './options';
import Link from 'next/link';
import type { Calculation } from '../../../lib/api-types';
import type { Prior } from './prior';

type Props = ReturnType<typeof lotOptions> & {
  lang: Lang;
  baseline: string;
  timeZone: string;
  year: number;
  original: [string, string];
  prior: Prior | null;
  holdings: Calculation['holdings'];
};
type Row = { lotId: string; quantity: string };
type Selection = { eventId: string; reference: string; lots: Row[] };

export function LotForm({
  lang,
  baseline,
  timeZone,
  year,
  original,
  trades,
  lots,
  prior,
  holdings,
}: Props) {
  const tr = copy(lang);
  const common = t(lang).report;
  const router = useRouter();
  const [selected, setSelected] = useState<Selection[]>([]);
  const [result, setResult] = useState<Awaited<ReturnType<typeof reviewLots>> | null>(null);
  const [pending, setPending] = useState(false);
  const report = result && 'report' in result ? result.report : null;
  const changes = report ? basisChanges(holdings, report.holdings) : [];
  const remaining = trades.filter(
    (trade) => !selected.some((row) => row.eventId === trade.eventId),
  );
  const label = (trade: Props['trades'][number]) =>
    [
      dateTime(trade.disposedAt, lang, timeZone),
      trade.accountId,
      qty(trade.quantity) + ' ' + trade.asset,
      trade.eventId,
    ].join(' · ');
  function change(next: Selection[]) {
    setResult(null);
    setSelected(next);
  }
  async function run(archiveReportId?: string) {
    if (pending) return;
    setPending(true);
    try {
      const choices = selected.map(({ eventId, reference, lots }) => {
        const { accountId, asset } = trades.find((row) => row.eventId === eventId)!;
        return { eventId, accountId, asset, reference: reference.trim(), lots };
      });
      const response = await reviewLots(baseline, choices, archiveReportId, prior?.id);
      setResult(response);
      if (archiveReportId && 'report' in response)
        router.push('/report/saved?saved=' + archiveReportId);
    } catch {
      setResult({ error: 'unavailable' });
    } finally {
      setPending(false);
    }
  }
  if (!trades.length && !prior) return <p>{tr.empty}</p>;
  return (
    <div className="identify-lots">
      {prior && (
        <section className="card">
          <h2>
            {tr.prior} · {prior.year} → {year}
          </h2>
          <p>{tr.carryHint}</p>
          <p>
            <Link prefetch={false} href={'/report/saved/' + prior.id + '/figures'}>
              <code>{prior.id}</code>
            </Link>
          </p>
          {prior.choices.map((choice) => (
            <details key={choice.eventId}>
              <summary>
                {choice.accountId} · {choice.asset} · {choice.eventId}
              </summary>
              <p>
                {tr.reference} · {choice.reference}
              </p>
              <ul>
                {choice.lots.map((lot) => (
                  <li key={lot.lotId}>
                    {qty(lot.quantity)} {choice.asset} · {lot.lotId}
                  </li>
                ))}
              </ul>
            </details>
          ))}
          <p>
            <Link href="/report/identify">{tr.without}</Link>
          </p>
        </section>
      )}
      <p>{trades.length ? tr.intro : tr.empty}</p>
      <p className="muted small">{tr.caution}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <fieldset disabled={pending}>
          {selected.map((item, index) => {
            const trade = trades.find((row) => row.eventId === item.eventId)!;
            const balance = splitBalance(trade.quantity, item.lots);
            const nextQuantity =
              balance?.status === 'remaining' && balance.amount.length <= 128 ? balance.amount : '';
            const candidates = lots.filter(
              (lot) =>
                lot.accountId === trade.accountId &&
                lot.asset === trade.asset &&
                Date.parse(lot.acquiredAt) <= Date.parse(trade.disposedAt) &&
                lot.eventId !== trade.eventId,
            );
            const update = (patch: Partial<Selection>) =>
              change(selected.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
            return (
              <section className="card" key={item.eventId}>
                <h2>{label(trade)}</h2>
                <label>
                  {tr.reference}
                  <input
                    required
                    maxLength={256}
                    autoComplete="off"
                    value={item.reference}
                    onChange={(e) => update({ reference: e.target.value })}
                  />
                  <span className="hint">{tr.refHelp}</span>
                </label>
                {!candidates.length && <p className="notice warn">{tr.noLots}</p>}
                {item.lots.map((row, i) => {
                  const setRow = (patch: Partial<Row>) =>
                    update({
                      lots: item.lots.map((entry, n) => (n === i ? { ...entry, ...patch } : entry)),
                    });
                  return (
                    <div className="lot-choice" key={i}>
                      <label>
                        {tr.lot} {i + 1}
                        <select
                          required
                          value={row.lotId}
                          onChange={(e) => setRow({ lotId: e.target.value })}
                        >
                          <option value="">—</option>
                          {candidates.map((lot) => (
                            <option
                              key={lot.id}
                              value={lot.id}
                              disabled={item.lots.some(
                                (other) => other !== row && other.lotId === lot.id,
                              )}
                            >
                              {dateTime(lot.acquiredAt, lang, timeZone)} · {qty(lot.quantity)}{' '}
                              {lot.asset} · {qty(lot.costBasis)} USD · {lot.id}
                            </option>
                          ))}
                        </select>
                        {row.lotId && <span className="hint">{row.lotId}</span>}
                      </label>
                      <label>
                        {tr.quantity} {i + 1}
                        <input
                          required
                          inputMode="decimal"
                          pattern="[0-9]+([.][0-9]+)?"
                          maxLength={128}
                          value={row.quantity}
                          onChange={(e) => setRow({ quantity: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        className="link"
                        aria-label={tr.remove + ' ' + tr.lot + ' ' + (i + 1)}
                        onClick={() =>
                          item.lots.length === 1
                            ? change(selected.filter((entry) => entry !== item))
                            : update({ lots: item.lots.filter((_, n) => n !== i) })
                        }
                      >
                        {tr.remove}
                      </button>
                    </div>
                  );
                })}
                <p role="status" className="small">
                  {!balance
                    ? tr.enterQuantity
                    : balance.status === 'balanced'
                      ? tr.balanced
                      : `${tr[balance.status]} · ${qty(balance.amount)} ${trade.asset}`}
                </p>
                {item.lots.length < candidates.length && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      update({ lots: [...item.lots, { lotId: '', quantity: nextQuantity }] })
                    }
                  >
                    {tr.addLot}
                  </button>
                )}
              </section>
            );
          })}
          {remaining.length > 0 && (
            <label>
              {tr.trade}
              <select
                value=""
                onChange={(e) => {
                  const trade = remaining.find((row) => row.eventId === e.target.value);
                  if (trade)
                    change([
                      ...selected,
                      {
                        eventId: trade.eventId,
                        reference: '',
                        lots: [{ lotId: '', quantity: trade.quantity }],
                      },
                    ]);
                }}
              >
                <option value="">—</option>
                {remaining.map((trade) => (
                  <option key={trade.eventId} value={trade.eventId}>
                    {label(trade)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(prior || selected.length > 0) && <button type="submit">{tr.preview}</button>}
        </fieldset>
      </form>
      <div role="status">{pending ? tr.working : null}</div>
      {result && 'error' in result && (
        <p className="notice error" role="alert">
          {tr[result.error]}
        </p>
      )}
      {report?.provenance && report.summary.model === 'us_capital_gains' && (
        <section className="card" aria-live="polite">
          <h2>
            {tr.results} · {year}
          </h2>
          <p>
            {tr.short} · {money(original[0], 'USD')} → {money(report.summary.shortTerm.gain, 'USD')}
          </p>
          <p>
            {tr.long} · {money(original[1], 'USD')} → {money(report.summary.longTerm.gain, 'USD')}
          </p>
          <p>
            {tr.issues} · {report.issues.length}
          </p>
          <h3>{tr.holdings}</h3>
          {changes.length ? (
            <ul>
              {changes.map((row) => (
                <li key={JSON.stringify([row.accountId, row.asset])}>
                  {row.accountId} · {row.asset} · {qty(row.before)} → {qty(row.after)} USD
                </li>
              ))}
            </ul>
          ) : (
            <p>{tr.same}</p>
          )}
          <ul>
            {report.disposals
              .filter(
                (d) =>
                  (d.kind === 'sale' || d.kind === 'swap') &&
                  selected.some((entry) => entry.eventId === d.eventId),
              )
              .map((d) => (
                <li key={d.id}>
                  {d.eventId} · {d.lotId} · {qty(d.quantity)} {d.asset} · {tr.basis}{' '}
                  {qty(d.costBasis)} USD · {tr.gain} {qty(d.gain)} USD
                </li>
              ))}
          </ul>
          <p className="muted small">
            {common.reportId} <code>{report.provenance.reportId}</code>
          </p>
          <DownloadReport
            json={JSON.stringify(report)}
            filename={'svdt-us-' + year + '-' + report.provenance.reportId + '.json'}
            demo={false}
            label={common.download}
            packageLabel={common.accountantPackage}
            packageError={common.packageError}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => void run(report.provenance!.reportId)}
          >
            {common.archive}
          </button>
        </section>
      )}
    </div>
  );
}
