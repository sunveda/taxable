'use client';
import Link from 'next/link';
import type { DisposalPreview } from '@svdt/tax-engine';
import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import { estimateSale } from './action';
import { date, money } from '../../lib/format';
import { saleCopy } from './copy';
import { t, type Lang } from '../../lib/i18n';
import { SourceLinks } from '../source-links';
import { AverageBasisEvidence } from '../report/average-basis';

export function SaleForm({
  lang,
  currency,
  reportId,
  initialTime,
  initialAsset,
  initialAccount,
  revision,
}: {
  lang: Lang;
  currency: string;
  reportId: string | undefined;
  initialTime: string;
  initialAsset: string;
  initialAccount: string;
  revision: string;
}) {
  const tr = saleCopy(lang);
  const [result, setResult] = useState<Awaited<ReturnType<typeof estimateSale>>>();
  const [busy, start] = useTransition();
  const [saleTime, setSaleTime] = useState(initialTime);
  const form = useRef<HTMLFormElement>(null);
  const invalidField = result && 'error' in result ? result.field : undefined;
  useEffect(() => {
    if (!invalidField || busy) return;
    const input = form.current?.elements.namedItem(invalidField);
    if (input instanceof HTMLInputElement) input.focus();
  }, [result, invalidField, busy]);
  function fieldProps(name: string) {
    return {
      name,
      'aria-invalid': name === invalidField || undefined,
      'aria-describedby': name === invalidField ? 'sale-error' : undefined,
    };
  }
  const preview = result && 'preview' in result ? result.preview : undefined;
  return (
    <>
      <form
        ref={form}
        method="post"
        className="card stack"
        onChange={() => setResult(undefined)}
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          setResult(undefined);
          start(async () => {
            try {
              setResult(await estimateSale(fields));
            } catch {
              setResult({ error: tr.unavailable });
            }
          });
        }}
      >
        {reportId && <input type="hidden" name="reportId" value={reportId} />}
        <input type="hidden" name="settings" value={revision} />
        <fieldset className="stack" disabled={busy} style={{ border: 0, padding: 0, minWidth: 0 }}>
          <label>
            {tr.account}
            <input
              required
              maxLength={256}
              {...fieldProps('account')}
              defaultValue={initialAccount}
            />
          </label>
          <label>
            {tr.asset}
            <input
              required
              maxLength={256}
              {...fieldProps('asset')}
              defaultValue={initialAsset}
              placeholder="BTC"
            />
          </label>
          <label>
            {tr.quantity}
            <input required maxLength={128} {...fieldProps('quantity')} inputMode="decimal" />
          </label>
          <label>
            {tr.proceeds} ({currency})
            <input required maxLength={128} {...fieldProps('proceeds')} inputMode="decimal" />
          </label>
          <label>
            {tr.fee} ({currency})
            <input maxLength={128} {...fieldProps('fee')} inputMode="decimal" />
          </label>
          <label>
            {tr.at}
            <input
              required
              type="datetime-local"
              step="0.001"
              {...fieldProps('at')}
              defaultValue={initialTime}
              onChange={(e) => setSaleTime(e.currentTarget.value)}
              aria-describedby={invalidField === 'at' ? 'sale-error' : 'sale-time'}
            />
          </label>
          <span id="sale-time" className="small muted">
            {saleTime && <time dateTime={saleTime + 'Z'}>{saleTime.replace('T', ' ')} UTC</time>}
          </span>
          {reportId && (
            <label className="sale-compare-choice">
              <input type="checkbox" name="compare" value="yes" />
              {tr.compare}
            </label>
          )}
          <div>
            <button>{busy ? tr.busy : tr.submit}</button>
          </div>
        </fieldset>
      </form>
      {result && 'error' in result && (
        <p role="alert" id="sale-error">
          {result.error}
        </p>
      )}
      {preview && (
        <section className="card sale-results" aria-live="polite">
          <h2>{tr.gain}</h2>
          {preview.replayedTrades > 0 && <p>{tr.replayed(preview.replayedTrades)}</p>}
          <p>
            <strong>
              {preview.gain} {preview.reportingCurrency}
            </strong>
          </p>
          <p>
            {tr.estimated} · {preview.quantity} {preview.asset} · {preview.accountId} ·{' '}
            {preview.asOf}
          </p>
          {preview.withoutSelections && result && 'gainDifference' in result && (
            <SaleComparison
              selected={preview}
              standard={preview.withoutSelections}
              difference={result.gainDifference}
              lang={lang}
            />
          )}
          {preview.withoutSelections && <h3>{tr.withSelections}</h3>}
          <SaleDetails preview={preview} lang={lang} />
        </section>
      )}
    </>
  );
}

function SaleAmounts({
  amounts,
  currency,
  lang,
}: {
  amounts: Pick<DisposalPreview, 'proceeds' | 'sellingCosts' | 'costBasis'>;
  currency: string;
  lang: Lang;
}) {
  const tr = saleCopy(lang);
  return (
    <dl className="breakdown saved-amounts">
      <dt>{tr.grossProceeds}</dt>
      <dd>
        {amounts.proceeds} {currency}
      </dd>
      <dt>{tr.cost}</dt>
      <dd>
        {amounts.sellingCosts} {currency}
      </dd>
      <dt>{tr.basis}</dt>
      <dd>
        {amounts.costBasis} {currency}
      </dd>
    </dl>
  );
}

export function SaleComparison({
  selected,
  standard,
  difference,
  lang,
}: {
  selected: DisposalPreview;
  standard: DisposalPreview;
  difference: string;
  lang: Lang;
}) {
  const tr = saleCopy(lang);
  const currency = selected.reportingCurrency;
  return (
    <>
      <p>
        {tr.difference}{' '}
        <strong>
          {difference} {currency}
        </strong>
      </p>
      <table className="sale-comparison">
        <caption>
          {tr.gain} ({currency})
        </caption>
        <thead>
          <tr>
            <td />
            <th scope="col">{tr.withSelections}</th>
            <th scope="col">{tr.withoutSelections}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{tr.basis}</th>
            <td>{selected.costBasis}</td>
            <td>{standard.costBasis}</td>
          </tr>
          <tr>
            <th scope="row">{tr.gain}</th>
            <td>{selected.gain}</td>
            <td>{standard.gain}</td>
          </tr>
          {(['short', 'long', 'unknown'] as const).map((term) => {
            const left = selected.holdingPeriodGains?.[term];
            const right = standard.holdingPeriodGains?.[term];
            if (left == null && right == null) return null;
            return (
              <tr key={term}>
                <th scope="row">{tr[term]}</th>
                <td>{left ?? tr.none}</td>
                <td>{right ?? tr.none}</td>
              </tr>
            );
          })}
          <tr>
            <th scope="row">{tr.issues}</th>
            <td>{selected.issues.length}</td>
            <td>{standard.issues.length}</td>
          </tr>
        </tbody>
      </table>
      {(selected.issues.length > 0 ||
        standard.issues.length > 0 ||
        selected.basisShortfall ||
        standard.basisShortfall) && <p className="notice warn">{tr.comparisonWarning}</p>}
      <details className="sale-standard">
        <summary>{tr.comparisonDetails}</summary>
        <SaleDetails preview={standard} lang={lang} />
      </details>
    </>
  );
}

function SaleDetails({ preview, lang }: { preview: DisposalPreview; lang: Lang }) {
  const tr = saleCopy(lang);
  return (
    <>
      <SaleAmounts amounts={preview} currency={preview.reportingCurrency} lang={lang} />
      <details>
        <summary>{tr.calculationInputs}</summary>
        <dl className="breakdown saved-amounts">
          <dt>{t(lang).settings.taxYear}</dt>
          <dd>{preview.taxYear}</dd>
          <dt>{tr.localSaleDate}</dt>
          <dd>
            {date(preview.asOf, lang, preview.timeZone)} · {preview.timeZone}
          </dd>
          {preview.costBasisMethod && (
            <>
              <dt>{t(lang).settings.method}</dt>
              <dd>{t(lang).method[preview.costBasisMethod]}</dd>
            </>
          )}
        </dl>
      </details>
      {preview.holdingPeriodGains && (
        <section>
          <h3>{tr.termGains}</h3>
          <dl className="breakdown saved-amounts">
            {(['short', 'long', 'unknown'] as const).map((term) => {
              const gain = preview.holdingPeriodGains?.[term];
              return gain != null ? (
                <Fragment key={term}>
                  <dt>{tr[term]}</dt>
                  <dd>
                    {gain} {preview.reportingCurrency}
                  </dd>
                </Fragment>
              ) : null;
            })}
          </dl>
        </section>
      )}
      {preview.basisShortfall && <p className="notice warn">{tr.shortfall}</p>}
      <h3>{tr.allocations}</h3>
      <ol className="sale-lines">
        {preview.lines.map((line, i) => (
          <li key={i}>
            <dl>
              <div>
                <dt>{preview.jurisdiction === 'us' ? tr.lot : tr.basisEvidence}</dt>
                <dd>
                  {preview.jurisdiction === 'us' ? (
                    <>
                      {line.lotId ?? tr.none}
                      {line.acquisitionEventId && (
                        <div>
                          <Link
                            href={{
                              pathname: '/transactions',
                              query: { eventId: line.acquisitionEventId },
                            }}
                            prefetch={false}
                          >
                            {tr.sourceTransaction}
                          </Link>
                        </div>
                      )}
                      {line.basisShortfall && <div>{tr.unsupportedUnits}</div>}
                    </>
                  ) : line.averageBasis ? (
                    <details>
                      <summary>{t(lang).method[line.averageBasis.method]}</summary>
                      <AverageBasisEvidence
                        d={{ ...line, asset: preview.asset }}
                        currency={preview.reportingCurrency}
                        through={preview.asOf}
                        lang={lang}
                      />
                    </details>
                  ) : line.basisShortfall ? (
                    tr.unsupportedUnits
                  ) : (
                    tr.noEvidence
                  )}
                </dd>
              </div>
              <div>
                <dt>{tr.quantity}</dt>
                <dd>
                  {line.quantity} {preview.asset}
                </dd>
              </div>
              <div>
                <dt>{tr.basis}</dt>
                <dd>
                  {line.costBasis} {preview.reportingCurrency}
                </dd>
              </div>
              <div>
                <dt>{tr.gain}</dt>
                <dd>
                  <details>
                    <summary
                      aria-label={`${tr.gainCalculation} · ${line.gain} ${preview.reportingCurrency}`}
                    >
                      {line.gain} {preview.reportingCurrency}
                    </summary>
                    <SaleAmounts amounts={line} currency={preview.reportingCurrency} lang={lang} />
                  </details>
                </dd>
              </div>
              {preview.jurisdiction === 'us' && (
                <div>
                  <dt>{tr.term}</dt>
                  <dd>
                    {line.term ? tr[line.term] : tr.unknown}
                    {line.acquiredAt && (
                      <div className="small muted">
                        {tr.acquired} <time dateTime={line.acquiredAt}>{line.acquiredAt}</time>
                      </div>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </li>
        ))}
      </ol>
      {preview.issues.length > 0 && (
        <details>
          <summary>
            {tr.issues} ({preview.issues.length})
          </summary>
          <ul>
            {preview.issues.map((issue, i) => (
              <li key={i}>
                {t(lang).issue(
                  issue,
                  (value) => money(value, preview.reportingCurrency),
                  'preview',
                )}
                {issue.sourceEventIds?.map((id) => (
                  <div key={id}>
                    <SourceLinks id={id} />
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
