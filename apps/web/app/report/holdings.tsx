import { isFiat, dec } from '@svdt/domain';
import { saleCopy } from '../preview-sale/copy';
import Link from 'next/link';
import { Fragment } from 'react';
import { indexLotHistory } from '@svdt/tax-engine';
import { lineAnchor, lineCopy, type BalanceRole } from './transaction-lines';
import { LotReductions } from './lot-reductions';
import { SourceLinks } from '../source-links';
import type { Lot } from '../../lib/api-types';
import type { Calculation } from '../../lib/api-types';
import { asset, date, money, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';

export function Holdings({
  linked,
  calc,
  lang,
}: {
  linked?: ReadonlyMap<Lot, BalanceRole> | undefined;
  calc: Pick<
    Calculation,
    'holdings' | 'lots' | 'transferMatches' | 'reportingCurrency' | 'taxYear' | 'timeZone'
  >;
  lang: Lang;
}) {
  const { report: tr, tx } = t(lang);
  const previewLabel = saleCopy(lang).title;
  const cur = calc.reportingCurrency;
  const balances = new Map<string, Lot[]>();
  for (const lot of calc.lots) {
    if (!lot.yearEnd) continue;
    const key = JSON.stringify([lot.asset, lot.accountId]);
    const entries = balances.get(key);
    if (entries) entries.push(lot);
    else balances.set(key, [lot]);
  }
  const history = balances.size ? indexLotHistory(calc.lots) : undefined;
  const matches = new Map(calc.transferMatches.map((match) => [match.transferId, match]));
  return (
    <section className="card">
      <h2>{tr.holdings}</h2>
      {calc.holdings.length === 0 ? (
        <p className="empty">{tr.none}</p>
      ) : (
        <>
          <p className="small muted">{tr.holdingsHistory}</p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr.asset}</th>
                  <th>{tr.account}</th>
                  <th className="num">{tr.quantity}</th>
                  <th className="num">{tr.costBasis}</th>
                  <th scope="col">{previewLabel}</th>
                </tr>
              </thead>
              <tbody>
                {calc.holdings.map((h) => {
                  const key = JSON.stringify([h.asset, h.accountId]);
                  const lots = balances.get(key);
                  return (
                    <Fragment key={key}>
                      <tr>
                        <td>
                          <Link
                            prefetch={false}
                            href={{
                              pathname: '/transactions',
                              query: {
                                asset: h.asset,
                                ...(h.accountId && { wallet: h.accountId }),
                                throughYear: String(calc.taxYear),
                                timeZone: calc.timeZone,
                              },
                            }}
                            aria-label={tx.assetHistory(h.asset, h.accountId ?? undefined)}
                          >
                            {asset(h.asset)}
                          </Link>
                        </td>
                        <td>{h.accountId ?? tr.allWallets}</td>
                        <td className="num">{qty(h.quantity)}</td>
                        <td className="num">{money(h.costBasis, cur)}</td>
                        <td>
                          {!isFiat(h.asset) && dec(h.quantity).greaterThan(0) && (
                            <Link
                              prefetch={false}
                              href={{
                                pathname: '/preview-sale',
                                query: {
                                  asset: h.asset,
                                  ...(h.accountId && { account: h.accountId }),
                                },
                              }}
                              aria-label={[previewLabel, h.asset, h.accountId]
                                .filter(Boolean)
                                .join(' · ')}
                            >
                              {previewLabel}
                            </Link>
                          )}
                        </td>
                      </tr>
                      {lots && history && (
                        <tr>
                          <td colSpan={5}>
                            <details
                              className="explain lot-balances"
                              open={lots.some((lot) => linked?.has(lot))}
                            >
                              <summary>
                                {tr.openLots(
                                  asset(h.asset),
                                  h.accountId ?? tr.allWallets,
                                  lots.length,
                                )}
                              </summary>
                              <ol>
                                {lots.map((lot, index) => (
                                  <LotBalance
                                    key={index}
                                    link={linked?.get(lot)}
                                    lot={lot}
                                    history={history}
                                    matches={matches}
                                    lang={lang}
                                    timeZone={calc.timeZone}
                                    cur={cur}
                                  />
                                ))}
                              </ol>
                            </details>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function LotBalance({
  link,
  lot,
  history,
  matches,
  lang,
  timeZone,
  cur,
}: {
  link: BalanceRole | undefined;
  lot: Lot;
  history: ReturnType<typeof indexLotHistory<Lot>>;
  matches: Map<string, Calculation['transferMatches'][number]>;
  lang: Lang;
  timeZone: string;
  cur: string;
}) {
  const tr = t(lang).report;
  if (!lot.yearEnd) return null;
  const { trail, complete } = history(lot.id);
  return (
    <li id={link ? lineAnchor('open-lot', lot.id) : undefined} tabIndex={link ? -1 : undefined}>
      <strong>
        {qty(lot.yearEnd.quantity)} {asset(lot.asset)} · {tr.costBasis} {qty(lot.yearEnd.costBasis)}{' '}
        {cur}
      </strong>
      <div>
        {tr.acquiredAt} · {date(lot.acquiredAt, lang, timeZone)}
      </div>
      {!complete && <div>{tr.incompleteLotHistory}</div>}
      {trail.map((step) => (
        <div key={step.id}>
          {tr.origins[step.origin] ?? step.origin} · {step.accountId} ·{' '}
          {step.eventId ? (
            <SourceLinks id={step.eventId} match={matches.get(step.eventId)} />
          ) : (
            tr.noLinkedEvent
          )}
        </div>
      ))}
      <LotReductions
        expanded={link === 'reduced' || link === 'both'}
        lot={lot}
        lang={lang}
        currency={cur}
        source={(id) => <SourceLinks id={id} match={matches.get(id)} />}
      />
      {link && <a href="#transaction-lines">{lineCopy[lang].back}</a>}
    </li>
  );
}
