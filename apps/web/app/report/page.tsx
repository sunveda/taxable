import { CalculationInputLinks } from '../calculation-input-links';
import { brokerCopy } from '../broker-statements/copy';
import { dec } from '@svdt/domain';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { Calculation, Disposal, Lot } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { saveReport } from './saved/actions';
import { SubmitButton } from '../submit-button';
import { DownloadReport } from './download-report';
import { getCalculation } from '../../lib/data';
import { asset, date, money, qty } from '../../lib/format';
import { describeValuation } from '../../lib/describe-valuation';
import { t, type Lang } from '../../lib/i18n';
import { SourceLinks } from '../source-links';
import { basisKey } from './basis-key';
import { RuleCitations } from './rule-citations';
import { YearSwitcher } from '../year-switcher';

export const metadata: Metadata = { title: 'Report' };

export default async function Report({
  searchParams,
}: {
  searchParams: Promise<{ transferPage?: string | string[] }>;
}) {
  const { transferPage } = await searchParams;
  const { session, calc, error } = await getCalculation();
  const tr = t(session.lang);
  const demo = calc !== null && getBackend().mode === 'demo';
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{tr.report.title(session.taxYear)}</h1>
          {calc ? (
            <p className="muted small">
              {tr.report.meta(
                `${calc.rulePack.id}@${calc.rulePack.version} (${calc.rulePack.status === 'draft' ? tr.report.draft : calc.rulePack.status})`,
                calc.engineVersion,
                calc.timeZone,
              )}
            </p>
          ) : null}
        </div>
        <YearSwitcher session={session} />
      </div>
      {getBackend().mode === 'api' && (
        <p>
          <Link href="/report/saved">{tr.report.history}</Link>
        </p>
      )}
      {getBackend().mode === 'api' && (
        <CalculationInputLinks
          session={session}
          currency={session.jurisdiction === 'us' ? 'USD' : 'JPY'}
        />
      )}
      {error || !calc ? (
        <div className="notice error">{error}</div>
      ) : (
        <>
          <section className="card report-download">
            <DownloadReport
              json={JSON.stringify(calc)}
              filename={`svdt-${demo ? 'demo-' : ''}${calc.rulePack.id}-${calc.taxYear}-${calc.provenance?.reportId ?? 'legacy'}.json`}
              demo={demo}
              label={tr.report.download}
              packageLabel={tr.report.accountantPackage}
              packageError={tr.report.packageError}
            />
            {!demo && calc.provenance && (
              <form action={saveReport}>
                <input type="hidden" name="reportId" value={calc.provenance.reportId} />
                <SubmitButton secondary>{tr.report.archive}</SubmitButton>
              </form>
            )}
            {calc.provenance ? (
              <p className="muted small">
                {tr.report.reportId} <code>{calc.provenance.reportId}</code>
              </p>
            ) : (
              <p className="muted small">{tr.report.legacyDownload}</p>
            )}
          </section>
          <ReturnFigures calc={calc} lang={session.lang} />
          <Disposals calc={calc} lang={session.lang} />
          <Income calc={calc} lang={session.lang} />
          <Holdings calc={calc} lang={session.lang} />
          {calc.transferMatches.length > 0 && (
            <MatchedTransfers
              matches={calc.transferMatches}
              lang={session.lang}
              requestedPage={transferPage}
            />
          )}
        </>
      )}
    </>
  );
}

function MatchedTransfers({
  matches,
  lang,
  requestedPage,
}: {
  requestedPage: string | string[] | undefined;
  matches: Calculation['transferMatches'];
  lang: Lang;
}) {
  const tr = t(lang).report;
  const pageSize = 25;
  const pages = Math.ceil(matches.length / pageSize);
  const page =
    typeof requestedPage === 'string' && /^[1-9]\d*$/.test(requestedPage)
      ? Math.min(Number(requestedPage), pages)
      : 1;
  const start = (page - 1) * pageSize;
  const pageHref = (n: number) => '/report?transferPage=' + n + '#matched-transfers';
  return (
    <section id="matched-transfers" className="card">
      <details open={requestedPage !== undefined}>
        <summary>
          {tr.matchedTransfers} ({matches.length})
        </summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.withdrawal}</th>
                <th>{tr.deposit}</th>
                <th>{tr.inferredFee}</th>
              </tr>
            </thead>
            <tbody>
              {matches
                .slice(start, start + pageSize)
                .map(({ transferId, withdrawalId, depositId, evidence }) => (
                  <tr key={transferId}>
                    <td>
                      {evidence && (
                        <>
                          <div>
                            {qty(evidence.sentQuantity)} {asset(evidence.asset)} ·{' '}
                            {evidence.fromAccountId}
                          </div>
                          <time dateTime={evidence.withdrawnAt}>{evidence.withdrawnAt}</time>
                          <br />
                        </>
                      )}
                      <SourceLinks id={withdrawalId} />
                    </td>
                    <td>
                      {evidence && (
                        <>
                          <div>
                            {qty(evidence.receivedQuantity)} {asset(evidence.asset)} ·{' '}
                            {evidence.toAccountId}
                          </div>
                          <time dateTime={evidence.depositedAt}>{evidence.depositedAt}</time>
                          <br />
                        </>
                      )}
                      <SourceLinks id={depositId} />
                    </td>
                    <td>
                      {evidence
                        ? qty(evidence.feeQuantity) + ' ' + asset(evidence.asset)
                        : evidence === null
                          ? tr.outsideMatchYear
                          : tr.missingMatchEvidence}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <nav aria-label={tr.matchedTransfers}>
            {page > 1 && (
              <Link href={pageHref(page - 1)} prefetch={false}>
                {tr.previousTransfers}
              </Link>
            )}{' '}
            <span>
              {page} / {pages}
            </span>{' '}
            {page < pages && (
              <Link href={pageHref(page + 1)} prefetch={false}>
                {tr.nextTransfers}
              </Link>
            )}
          </nav>
        )}
      </details>
    </section>
  );
}

function disposalAnchor(id: string) {
  return 'disposal-' + Buffer.from(id).toString('base64url');
}

function ReturnFigures({ calc, lang }: { calc: Calculation; lang: Lang }) {
  const tr = t(lang);
  const cur = calc.reportingCurrency;
  const s = calc.summary;
  return (
    <section className="card">
      <h2>{tr.report.returnFigures(cur)}</h2>
      {s.model === 'jp_miscellaneous_income' ? (
        <dl className="breakdown" style={{ maxWidth: 480 }}>
          <dt>{tr.overview.revenue}</dt>
          <dd>{money(s.reported.revenue, cur)}</dd>
          <dt>{tr.overview.expenses}</dt>
          <dd>{money(s.reported.necessaryExpenses, cur)}</dd>
          <dt className="total">{tr.overview.jpHeadline}</dt>
          <dd className="total">{money(s.reported.taxableMiscellaneousIncome, cur)}</dd>
        </dl>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Form 8949</th>
                <th className="num">{tr.report.proceeds}</th>
                <th className="num">{tr.report.costBasis}</th>
                <th className="num">{tr.report.gain}</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  [tr.report.shortPart, s.form8949Totals.partI],
                  [tr.report.longPart, s.form8949Totals.partII],
                ] as const
              ).map(([label, p]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{money(p.proceeds, cur)}</td>
                  <td className="num">{money(p.costBasis, cur)}</td>
                  <td className="num">{money(p.gain, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.model === 'us_capital_gains' && s.form8949 && s.form8949.length > 0 && (
        <details className="explain">
          <summary>
            {tr.report.ledgerLines} ({s.form8949.length})
          </summary>
          <div className="table-wrap">
            <table aria-label={tr.report.ledgerLines}>
              <thead>
                <tr>
                  <th>{tr.report.ledgerPart}</th>
                  <th>{tr.report.ledgerDescription}</th>
                  <th>{tr.report.acquiredAt}</th>
                  <th>{tr.report.disposedAt}</th>
                  <th className="num">{tr.report.proceeds}</th>
                  <th className="num">{tr.report.costBasis}</th>
                  <th className="num">{tr.report.gain}</th>
                </tr>
              </thead>
              <tbody>
                {s.form8949.map((line) => (
                  <tr key={line.disposalId}>
                    <td>{line.part}</td>
                    <td>
                      <a href={'#' + disposalAnchor(line.disposalId)}>{line.description}</a>
                    </td>
                    <td>{line.dateAcquired}</td>
                    <td>{line.dateSold}</td>
                    <td className="num">{money(line.proceeds, cur)}</td>
                    <td className="num">{money(line.costBasis, cur)}</td>
                    <td className="num">{money(line.gain, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {s.model === 'us_capital_gains' && (
        <p>
          <Link href="/broker-statements">{brokerCopy(lang).title}</Link>
        </p>
      )}
    </section>
  );
}

function Disposals({ calc, lang }: { calc: Calculation; lang: Lang }) {
  const tr = t(lang).report;
  const cur = calc.reportingCurrency;
  const lots = new Map(calc.lots.map((l) => [l.id, l]));
  const matches = new Map(calc.transferMatches.map((m) => [m.transferId, m]));
  const us = calc.summary.model === 'us_capital_gains';
  return (
    <section className="card">
      <h2>{tr.disposals}</h2>
      {calc.disposals.length === 0 ? (
        <p className="empty">{tr.none}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.asset}</th>
                <th>{tr.account}</th>
                <th>{tr.disposedAt}</th>
                <th className="num">{tr.proceeds}</th>
                <th className="num">{tr.costBasis}</th>
                <th className="num">{tr.gain}</th>
                {us ? <th>{tr.term}</th> : null}
                <th>{tr.why}</th>
              </tr>
            </thead>
            <tbody>
              {calc.disposals.map((d) => (
                <tr key={d.id} id={disposalAnchor(d.id)} tabIndex={-1}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {qty(d.quantity)} {asset(d.asset)}
                  </td>
                  <td>{d.accountId}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {date(d.disposedAt, lang, calc.timeZone)}
                  </td>
                  <td className="num">{money(subtract(d.proceeds, d.sellingCosts), cur)}</td>
                  <td className="num">{money(d.costBasis, cur)}</td>
                  <td className={`num ${d.gain.startsWith('-') ? 'gain-neg' : 'gain-pos'}`}>
                    {money(d.gain, cur, { sign: true })}
                  </td>
                  {us ? (
                    <td>{d.term === 'long' ? tr.long : d.term === 'short' ? tr.short : '—'}</td>
                  ) : null}
                  <td>
                    <Explain
                      d={d}
                      matches={matches}
                      lot={d.lotId ? lots.get(d.lotId) : undefined}
                      calc={calc}
                      lang={lang}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Provenance drill-down (ADR-0012): the basis source, the source event, and rule citations. */
function Explain({
  d,
  lot,
  matches,
  calc,
  lang,
}: {
  d: Disposal;
  lot: Lot | undefined;
  matches: Map<string, Calculation['transferMatches'][number]>;
  calc: Calculation;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const basis = d.basisShortfall
    ? tr.shortfall
    : lot
      ? lot.origin === 'transfer'
        ? tr.transferredLot(date(lot.acquiredAt, lang, calc.timeZone))
        : tr.lotFrom(
            tr.origins[lot.origin] ?? lot.origin,
            date(lot.acquiredAt, lang, calc.timeZone),
          )
      : tr.averageCost(t(lang).method[calc.methods[d.asset] ?? 'TOTAL_AVERAGE']);
  const average = d.averageBasis;
  const unitsAndCost = (units: string, cost: string) =>
    `${qty(units)} ${asset(d.asset)} · ${qty(cost)} ${calc.reportingCurrency}`;
  return (
    <details className="explain">
      <summary>{basis}</summary>
      {average && (
        <dl className="breakdown">
          {average.method === 'MOVING_AVERAGE' ? (
            <>
              <dt>{tr.poolBeforeSale}</dt>
              <dd>{unitsAndCost(average.poolQuantity, average.poolCost)}</dd>
            </>
          ) : (
            <>
              <dt>{tr.openingPool}</dt>
              <dd>{unitsAndCost(average.openingQuantity, average.openingCost)}</dd>
              <dt>{tr.acquiredInYear}</dt>
              <dd>{unitsAndCost(average.acquiredQuantity, average.acquiredCost)}</dd>
              <dt>{tr.annualUnitCost}</dt>
              <dd>
                {qty(average.unitCost)} {calc.reportingCurrency} / {asset(d.asset)}
              </dd>
            </>
          )}
          <dt>{tr.allocatedBasis}</dt>
          <dd>{unitsAndCost(d.quantity, d.costBasis)}</dd>
        </dl>
      )}
      <ul>
        <li>
          <SourceLinks id={d.eventId} match={matches.get(d.eventId)} />
        </li>
        {d.proceedsSource && (
          <li>
            {tr.proceeds} · {describeValuation(d.proceedsSource, lang, calc.reportingCurrency)}
          </li>
        )}
        {d.sellingCostsSource && (
          <li>
            {tr.sellingCosts} ·{' '}
            {describeValuation(d.sellingCostsSource, lang, calc.reportingCurrency)}
          </li>
        )}
        {lot?.eventId && lot.eventId !== d.eventId ? (
          <li>
            ← <SourceLinks id={lot.eventId} match={matches.get(lot.eventId)} />
          </li>
        ) : null}
        {d.lotId && (
          <li>
            <Link
              href={{
                pathname: '/report/basis',
                query: { disposalId: d.id, basis: basisKey(calc, d) },
              }}
              prefetch={false}
            >
              {tr.lotHistory}
            </Link>
          </li>
        )}
        <RuleCitations pack={calc.rulePack} ids={d.ruleRefs} />
      </ul>
    </details>
  );
}

function Income({ calc, lang }: { calc: Calculation; lang: Lang }) {
  const tr = t(lang).report;
  const cur = calc.reportingCurrency;
  return (
    <section className="card">
      <h2>{tr.income}</h2>
      {calc.income.length === 0 ? (
        <p className="empty">{tr.none}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.asset}</th>
                <th>{tr.account}</th>
                <th>{tr.receivedAt}</th>
                <th className="num">{tr.value}</th>
                <th>{tr.taxable}</th>
                <th>{t(lang).tx.source}</th>
              </tr>
            </thead>
            <tbody>
              {calc.income.map((i) => (
                <tr key={i.id}>
                  <td>
                    {qty(i.quantity)} {asset(i.asset)} <span className="badge">{i.incomeType}</span>
                  </td>
                  <td>{i.accountId}</td>
                  <td>{date(i.receivedAt, lang, calc.timeZone)}</td>
                  <td className="num">
                    {money(i.value, cur)}
                    {i.valueSource && (
                      <details className="explain">
                        <summary>{tr.priceSource}</summary>
                        {describeValuation(i.valueSource, lang, cur)}
                      </details>
                    )}
                  </td>
                  <td>{i.taxable ? '✓' : '—'}</td>
                  <td>
                    <SourceLinks id={i.eventId} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Holdings({ calc, lang }: { calc: Calculation; lang: Lang }) {
  const tr = t(lang).report;
  const cur = calc.reportingCurrency;
  return (
    <section className="card">
      <h2>{tr.holdings}</h2>
      {calc.holdings.length === 0 ? (
        <p className="empty">{tr.none}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.asset}</th>
                <th>{tr.account}</th>
                <th className="num">{tr.quantity}</th>
                <th className="num">{tr.costBasis}</th>
              </tr>
            </thead>
            <tbody>
              {calc.holdings.map((h) => (
                <tr key={`${h.asset}:${h.accountId ?? '*'}`}>
                  <td>{asset(h.asset)}</td>
                  <td>{h.accountId ?? '—'}</td>
                  <td className="num">{qty(h.quantity)}</td>
                  <td className="num">{money(h.costBasis, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function subtract(a: string, b: string): string {
  // Exact: both are decimal strings from the API.
  return dec(a).minus(dec(b)).toFixed();
}
