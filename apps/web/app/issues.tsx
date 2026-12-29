import { BasisFields, SpendFields } from './movement-fields';
import Link from 'next/link';
import type { Calculation, Issue } from '../lib/api-types';
import { openingTarget, openingCopy } from '../lib/opening-balances';
import { asset, impactMoney, money, swing } from '../lib/format';
import { t, type Lang } from '../lib/i18n';
import { indexTransferMatches, SourceLinks } from './source-links';
import { CorrectionForm } from './correction-form';

/** Fix-queue items, in the engine's order (largest impact first, unknowns never buried). */
export function IssueList({
  issues,
  transferMatches,
  currency,
  timeZone,
  lang,
  openingReport,
  limit,
  readOnly = false,
}: {
  issues: Issue[];
  transferMatches: Calculation['transferMatches'];
  currency: string;
  timeZone: string;
  lang: Lang;
  openingReport?: { issues: Issue[]; reportId: string } | undefined;
  limit?: number;
  readOnly?: boolean;
}) {
  const tr = t(lang);
  const shown = limit ? issues.slice(0, limit) : issues;
  if (shown.length === 0) return <p className="empty">{tr.fixes.empty}</p>;
  const matches = indexTransferMatches(transferMatches);
  return (
    <ul className="issues">
      {shown.map((i) => (
        <IssueItem
          key={i.id}
          issue={i}
          readOnly={readOnly}
          openingReport={openingReport}
          matches={matches}
          currency={currency}
          timeZone={timeZone}
          lang={lang}
        />
      ))}
    </ul>
  );
}

function IssueItem({
  openingReport,
  readOnly,
  issue,
  matches,
  currency,
  timeZone,
  lang,
}: {
  openingReport: { issues: Issue[]; reportId: string } | undefined;
  readOnly: boolean;
  issue: Issue;
  matches: ReturnType<typeof indexTransferMatches>;
  currency: string;
  timeZone: string;
  lang: Lang;
}) {
  const tr = t(lang);
  const fmt = (v: string) => money(v, currency);
  const amount = swing(issue.impact);
  const eventId = issue.eventIds[0];
  // The position in the full report stays stable through filtering and pagination.
  const openingRank =
    openingReport && !readOnly && openingTarget(issue)
      ? openingReport.issues.indexOf(issue) + 1
      : 0;
  const orphaned = issue.kind === 'orphaned_override';
  const sourceMatch = orphaned && eventId ? matches.bySource.get(eventId) : undefined;
  const resolution = issue.suggestedResolution;
  const priceAction =
    resolution?.override.action.type === 'set_unit_price' ? resolution.override.action : undefined;
  const quote = priceAction ? resolution?.referenceQuote : undefined;
  const stamp = priceAction ? (quote?.timestamp ?? resolution?.params?.['quotedAt']) : undefined;
  const quoteTime =
    stamp && /(Z|[+-]\d{2}:\d{2})$/i.test(stamp) && Number.isFinite(Date.parse(stamp))
      ? stamp
      : undefined;
  const suggestion = tr.suggestion(issue, currency, !!quoteTime);
  const suggestionDetails =
    issue.suggestedResolution && suggestion ? (
      <>
        {' '}
        <div className="suggestion-text">
          <strong>{tr.fixes.suggested}:</strong> {suggestion}{' '}
          <span className="badge">{tr.fixes.confidence(issue.suggestedResolution.confidence)}</span>
        </div>
        {quote && priceAction && (
          <div className="small muted">
            {quote.asset === priceAction.asset ? tr.fixes.quoteSource : tr.fixes.fxQuoteSource}
            {' · '}
            {quote.source}
            {' · '}1 {asset(quote.asset)} = {quote.unitPrice} {quote.currency}
          </div>
        )}
        {quoteTime && (
          <div className="small muted">
            {tr.fixes.quotedAt}{' '}
            <time dateTime={quoteTime} title={quoteTime}>
              {new Intl.DateTimeFormat(lang, {
                dateStyle: 'medium',
                timeStyle: 'long',
                timeZone,
              }).format(new Date(quoteTime))}
            </time>
          </div>
        )}
      </>
    ) : null;
  return (
    <li className="issue">
      <div className="issue-impact">
        {!issue.impactKnown ? (
          <span className="badge warn">{tr.fixes.unknown}</span>
        ) : amount === '0' ? (
          <span className="badge">{tr.fixes.review}</span>
        ) : (
          <>
            <div>{impactMoney(amount, currency, tr.overview.upTo)}</div>
            <span className="badge bad">{tr.fixes.impact}</span>
          </>
        )}
      </div>
      <div>
        <div>
          {sourceMatch && eventId
            ? tr.fixes.matchedSourceCorrection(eventId)
            : tr.issue(issue, fmt)}
        </div>
        {eventId ? (
          <div className="small muted">
            {tr.fixes.event}:{' '}
            {Array.from(new Set(issue.eventIds), (id, i) => (
              <span key={id}>
                {i > 0 && ' · '}
                {orphaned && !matches.bySource.has(id) ? (
                  <code>{id}</code>
                ) : (
                  <SourceLinks
                    id={id}
                    match={orphaned ? matches.bySource.get(id) : matches.byTransfer.get(id)}
                  />
                )}
              </span>
            ))}{' '}
            · {issue.taxYear}
          </div>
        ) : null}

        {readOnly ? (
          suggestionDetails
        ) : issue.suggestedResolution && suggestion ? (
          <CorrectionForm lang={lang} submitLabel={tr.fixes.apply} className="suggestion">
            {suggestionDetails}
            <input type="hidden" name="reportCurrency" value={currency} />
            <input
              type="hidden"
              name="eventId"
              value={issue.suggestedResolution.override.eventId}
            />
            {Object.entries(issue.suggestedResolution.override.action).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={String(v)} />
            ))}
          </CorrectionForm>
        ) : null}

        {issue.kind === 'negative_balance' ? (
          <p className="row small" style={{ marginTop: 8 }}>
            {issue.asset && (
              <Link
                prefetch={false}
                href={{
                  pathname: '/transactions',
                  query: {
                    asset: issue.asset,
                    ...(issue.params['accountId'] && { wallet: issue.params['accountId'] }),
                  },
                }}
              >
                {tr.tx.assetHistory(issue.asset, issue.params['accountId'])}
              </Link>
            )}
            {issue.params['accountId'] && (
              <Link
                prefetch={false}
                href={{ pathname: '/transactions', query: { wallet: issue.params['accountId'] } }}
              >
                {tr.tx.walletHistory(issue.params['accountId'])}
              </Link>
            )}
            {openingReport && openingRank > 0 && (
              <Link
                prefetch={false}
                href={{
                  pathname: '/opening-balances/lot',
                  query: { report: openingReport.reportId, rank: openingRank },
                }}
              >
                {openingCopy(lang).addFromWarning} →
              </Link>
            )}
            {!readOnly && <Link href="/import">{tr.fixes.importHistory} →</Link>}
          </p>
        ) : !readOnly && eventId ? (
          <ManualFix
            timeZone={timeZone}
            issue={issue}
            eventId={eventId}
            lang={lang}
            currency={currency}
          />
        ) : null}
      </div>
    </li>
  );
}

function ManualFix({
  timeZone,
  issue,
  eventId,
  lang,
  currency,
}: {
  issue: Issue;
  eventId: string;
  lang: Lang;
  currency: string;
  timeZone: string;
}) {
  const tr = t(lang);
  const hidden = (
    <>
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="reportCurrency" value={currency} />
    </>
  );
  switch (issue.kind) {
    case 'missing_price':
      return (
        <details className="manual">
          <summary>{tr.fixes.orManual}</summary>
          <CorrectionForm lang={lang} submitLabel={tr.fixes.save} secondary className="row">
            {hidden}
            <input type="hidden" name="type" value="set_unit_price" />
            <input type="hidden" name="asset" value={issue.params['asset'] ?? issue.asset ?? ''} />
            <label>
              {tr.fixes.unitPrice} ({currency})
              <input name="unitPrice" inputMode="decimal" required placeholder="0" />
            </label>
          </CorrectionForm>
        </details>
      );
    case 'missing_basis':
    case 'missing_acquisition_date': {
      // Both are fixed with set_cost_basis; when only the date is missing, the known basis
      // is filled in and the date is required.
      const dateOnly = issue.kind === 'missing_acquisition_date';
      const { spamAccount, asset: token, quantity, receivedAt } = issue.params;
      return (
        <>
          <details className="manual">
            <summary>{tr.fixes.orManual}</summary>
            <CorrectionForm lang={lang} submitLabel={tr.fixes.save} secondary className="row">
              {hidden}
              <BasisFields
                lang={lang}
                currency={currency}
                timeZone={timeZone}
                receivedAt={issue.params['receivedAt']}
                dateOnly={dateOnly}
                knownBasis={issue.params['costBasis']}
              />
            </CorrectionForm>
          </details>
          {!dateOnly && spamAccount && token && quantity && receivedAt && (
            <details className="manual">
              <summary>{tr.fixes.spamTitle}</summary>
              <p>{tr.fixes.spamHelp}</p>
              <CorrectionForm lang={lang} submitLabel={tr.fixes.spamSave} secondary>
                {hidden}
                <input type="hidden" name="type" value="mark_spam" />
                <input type="hidden" name="accountId" value={spamAccount} />
                <input type="hidden" name="asset" value={token} />
                <input type="hidden" name="quantity" value={quantity} />
                <input type="hidden" name="receivedAt" value={receivedAt} />
                <label className="confirm">
                  <input name="confirmed" value="spam" type="checkbox" required />{' '}
                  {tr.fixes.spamConfirm(quantity, token, spamAccount)}
                </label>
              </CorrectionForm>
            </details>
          )}
        </>
      );
    }
    case 'unmatched_withdrawal':
      return (
        <details className="manual">
          <summary>{tr.fixes.orManual}</summary>
          <div className="row" style={{ marginTop: 8 }}>
            <CorrectionForm lang={lang} submitLabel={tr.fixes.ownWallet} secondary>
              {hidden}
              <input type="hidden" name="type" value="classify_withdrawal" />
              <input type="hidden" name="as" value="own_wallet" />
            </CorrectionForm>
          </div>
          <CorrectionForm lang={lang} submitLabel={tr.fixes.spent} secondary className="row">
            {hidden}
            <SpendFields lang={lang} currency={currency} />
          </CorrectionForm>
        </details>
      );
    default:
      return null;
  }
}
