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
  initialTime,
  initialAsset,
  initialAccount,
  revision,
}: {
  lang: Lang;
  currency: string;
  initialTime: string;
  initialAsset: string;
  initialAccount: string;
  revision: string;
}) {
  const tr = saleCopy(lang);
  const [result, setResult] = useState<Awaited<ReturnType<typeof estimateSale>>>();
  const [busy, start] = useTransition();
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
            />
          </label>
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
        <section className="card" aria-live="polite">
          <h2>{tr.gain}</h2>
          <p>
            <strong>
              {preview.gain} {preview.reportingCurrency}
            </strong>
          </p>
          <p>
            {tr.estimated} · {preview.quantity} {preview.asset} · {preview.accountId} ·{' '}
            {preview.asOf}
          </p>
          <SaleAmounts amounts={preview} currency={preview.reportingCurrency} lang={lang} />
          <details>
            <summary>{tr.calculationInputs}</summary>
            <dl className="breakdown">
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
              <dl className="breakdown">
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
          <div style={{ overflowX: 'auto' }}>
            <table>
              <caption>{tr.allocations}</caption>
              <thead>
                <tr>
                  {(preview.jurisdiction === 'jp'
                    ? [tr.basisEvidence, tr.quantity, tr.basis, tr.gain]
                    : [tr.lot, tr.quantity, tr.basis, tr.gain, tr.term]
                  ).map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.lines.map((line, i) => (
                  <tr key={i}>
                    <td>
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
                    </td>
                    <td>{line.quantity}</td>
                    <td>{line.costBasis}</td>
                    <td>
                      <details>
                        <summary
                          aria-label={`${tr.gainCalculation} · ${line.gain} ${preview.reportingCurrency}`}
                        >
                          {line.gain} {preview.reportingCurrency}
                        </summary>
                        <SaleAmounts
                          amounts={line}
                          currency={preview.reportingCurrency}
                          lang={lang}
                        />
                      </details>
                    </td>
                    {preview.jurisdiction === 'us' && (
                      <td>
                        {line.term ? tr[line.term] : tr.unknown}
                        {line.acquiredAt && (
                          <div className="small muted">
                            {tr.acquired} <time dateTime={line.acquiredAt}>{line.acquiredAt}</time>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
    <dl className="breakdown">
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
