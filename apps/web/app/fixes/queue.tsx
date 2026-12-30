import Link from 'next/link';
import type { ComponentProps } from 'react';
import { prioritySummary, PriorityDetails } from './priority';
import { swing } from '../../lib/format';
import { t } from '../../lib/i18n';
import { IssueList } from '../issues';
import { groupKey, issueGroups } from './issue-groups';
import { categoryOf, isCategory, issueTypes } from './issue-types';

export type QueueParams = Record<string, string | string[] | undefined>;
const pageSize = 25;
export const decisions = ['all', 'applied', 'inactive', 'unknown'] as const;
export type Decision = (typeof decisions)[number];

// Keep the issue list and correction history independently filterable.
export function queueSelection(params: QueueParams, eventId: string | undefined) {
  const impact = ['top', 'target', 'amount', 'unknown', 'review'].find(
    (value) => value === params.impact,
  );
  const suggestion = ['yes', 'no'].find((value) => value === params.suggestion);
  const kind = isCategory(params.kind) ? params.kind : undefined;
  const issueYear = typeof params.issueYear === 'string' ? params.issueYear : '';
  const asset = typeof params.asset === 'string' ? params.asset : undefined;
  const wallet = typeof params.wallet === 'string' ? params.wallet : undefined;
  const requested =
    typeof params.page === 'string' && /^[1-9]\d*$/.test(params.page) ? Number(params.page) : 1;
  const spamOnly = params.history === 'spam';
  const decision = decisions.find((d) => spamOnly && d === params.decision) ?? 'all';
  function href(
    target: number,
    selectedImpact = impact,
    spam = spamOnly,
    outcome = decision,
    year = issueYear,
  ) {
    const query = new URLSearchParams();
    if (eventId) query.set('eventId', eventId);
    if (kind) query.set('kind', kind);
    if (asset) query.set('asset', asset);
    if (wallet) query.set('wallet', wallet);
    if (year) query.set('issueYear', year);
    if (selectedImpact) query.set('impact', selectedImpact);
    if (suggestion) query.set('suggestion', suggestion);
    if (spam) query.set('history', 'spam');
    if (spam && outcome !== 'all') query.set('decision', outcome);
    if (Number.isSafeInteger(target) && target > 1) query.set('page', String(target));
    return query.size ? '/fixes?' + query : '/fixes';
  }

  const historyHref = href(requested, impact, !spamOnly) + '#corrections';
  const clearHref =
    eventId || spamOnly
      ? {
          pathname: '/fixes',
          query: {
            ...(eventId && { eventId }),
            ...(spamOnly && { history: 'spam' }),
            ...(decision !== 'all' && { decision }),
          },
        }
      : '/fixes';
  return {
    issueYear,
    allYearsHref: href(1, impact, spamOnly, decision, ''),
    impact,
    suggestion,
    kind,
    asset,
    wallet,
    requested,
    spamOnly,
    href,
    historyHref,
    decision,
    decisionHref: (value: Decision) => href(requested, impact, true, value) + '#corrections',
    clearHref,
  };
}

export function FixQueue({
  reportYear,
  params,
  eventId,
  issues,
  ...props
}: Omit<ComponentProps<typeof IssueList>, 'limit'> & {
  reportYear: number;
  params: QueueParams;
  eventId: string | undefined;
}) {
  const { fixes: copy, tx } = t(props.lang);
  const {
    issueYear,
    allYearsHref,
    impact,
    suggestion,
    kind,
    asset,
    wallet,
    requested,
    spamOnly,
    decision,
    href,
    clearHref,
  } = queueSelection(params, eventId);
  const wallets = issueGroups(issues, props.lang, 'wallet', wallet);
  // Use the issue's reporting year, including prior history, without changing the calculation.
  const years = new Map<string, number>();
  for (const issue of issues) {
    const key = String(issue.taxYear).padStart(4, '0');
    years.set(key, (years.get(key) ?? 0) + 1);
  }
  if (issueYear && !years.has(issueYear)) years.set(issueYear, 0);
  const showYears =
    !!issueYear || years.size > 1 || (years.size === 1 && !years.has(String(reportYear)));
  const filtered = !!(kind || asset || wallet || impact || suggestion || issueYear);
  const candidates = issues.filter((issue) => {
    if (issueYear && issue.taxYear !== Number(issueYear)) return false;
    if (asset && groupKey(issue, 'asset') !== asset) return false;
    if (wallet && groupKey(issue, 'wallet') !== wallet) return false;
    if (kind && categoryOf(issue) !== kind) return false;
    if (suggestion && Boolean(issue.suggestedResolution) !== (suggestion === 'yes')) return false;
    if (!impact || impact === 'top' || impact === 'target') return true;
    if (!issue.impactKnown) return impact === 'unknown';
    return impact === (swing(issue.impact) === '0' ? 'review' : 'amount');
  });
  const priority =
    impact === 'top' || impact === 'target' ? prioritySummary(candidates, impact) : undefined;
  const matches = priority?.top ?? candidates;
  // A correction or a year change can remove the previous last page.
  const page = Math.min(
    Number.isSafeInteger(requested) ? requested : 1,
    Math.max(1, Math.ceil(matches.length / pageSize)),
  );
  const start = (page - 1) * pageSize;
  const shown = matches.slice(start, start + pageSize);
  if (!issues.length && !filtered)
    return <p className="empty">{eventId ? copy.noSourceIssues : copy.empty}</p>;
  return (
    <>
      <form className="row fix-filters" method="get" action="/fixes" key={href(page)}>
        {spamOnly && <input type="hidden" name="history" value="spam" />}
        {decision !== 'all' && <input type="hidden" name="decision" value={decision} />}
        {eventId && <input type="hidden" name="eventId" value={eventId} />}
        {showYears && (
          <label>
            {copy.issueYear}
            <select name="issueYear" defaultValue={issueYear} aria-describedby="issue-year-hint">
              <option value="">
                {copy.allYears} ({issues.length})
              </option>
              {[...years]
                .sort(([a], [b]) => Number(b) - Number(a))
                .map(([year, count]) => (
                  <option key={year} value={year}>
                    {year} ({count})
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          {copy.issueType}
          <select name="kind" defaultValue={kind ?? ''}>
            <option value="">
              {copy.allTypes} ({issues.length})
            </option>
            {issueTypes(issues, props.lang, kind).map(({ kind: value, label, count }) => (
              <option key={value} value={value}>
                {label} ({count})
              </option>
            ))}
          </select>
        </label>
        <label>
          {tx.assetId}
          <select name="asset" defaultValue={asset ?? ''}>
            <option value="">
              {copy.allAssets} ({issues.length})
            </option>
            {issueGroups(issues, props.lang, 'asset', asset).map(({ key, count, label }) => (
              <option key={key} value={key}>
                {label} ({count})
              </option>
            ))}
          </select>
        </label>
        {wallets.length > 0 && (
          <label>
            {copy.balanceWallet}
            <select name="wallet" defaultValue={wallet ?? ''}>
              <option value="">{copy.allIssues}</option>
              {wallets.map(({ key, count, label }) => (
                <option key={key} value={key}>
                  {label} ({count})
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {copy.impact}
          <select name="impact" defaultValue={impact ?? ''}>
            <option value="">{copy.allImpacts}</option>
            <option value="top">{copy.topImpact}</option>
            <option value="target">{copy.targetImpact}</option>
            <option value="amount">{copy.amountImpact}</option>
            <option value="unknown">{copy.unknown}</option>
            <option value="review">{copy.reviewOnly}</option>
          </select>
        </label>
        <label>
          {copy.suggested}
          <select name="suggestion" defaultValue={suggestion ?? ''}>
            <option value="">{copy.allIssues}</option>
            <option value="yes">{copy.withSuggestion}</option>
            <option value="no">{copy.withoutSuggestion}</option>
          </select>
        </label>
        <button className="button" type="submit">
          {tx.filter}
        </button>
        {filtered && (
          <Link href={clearHref} prefetch={false}>
            {tx.clearFilters}
          </Link>
        )}
      </form>
      <p className="small muted">
        {eventId ? copy.sourceTypeCounts : copy.typeCounts} {wallets.length > 0 && copy.walletHint}
      </p>
      {showYears && (
        <p id="issue-year-hint" className="small muted">
          {copy.yearHint(reportYear)}{' '}
          {issueYear && (
            <Link prefetch={false} href={allYearsHref}>
              {copy.clearYear}
            </Link>
          )}
        </p>
      )}
      {priority && (priority.estimated > 0 || priority.unknown > 0) && (
        <div className="priority-panel">
          <PriorityDetails
            summary={priority}
            currency={props.currency}
            lang={props.lang}
            unknownHref={href(1, 'unknown')}
          />
          {impact === 'top' && priority.estimated > 1 && (
            <p>
              <Link prefetch={false} href={href(1, 'target')}>
                {copy.reviewTarget} →
              </Link>
            </p>
          )}
          {priority.estimated > priority.top.length && (
            <Link prefetch={false} href={href(1, 'amount')}>
              {copy.allEstimates(priority.estimated)} →
            </Link>
          )}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="empty">{copy.noMatches}</p>
      ) : (
        <>
          <p className="small muted">
            {copy.range(start + 1, start + shown.length, matches.length, issues.length, !!eventId)}
          </p>
          <IssueList {...props} issues={shown} />
          {matches.length > pageSize && (
            <nav className="row" aria-label={copy.title}>
              {page > 1 && (
                <Link href={href(page - 1)} prefetch={false}>
                  ← {copy.previous}
                </Link>
              )}
              {start + shown.length < matches.length && (
                <Link href={href(page + 1)} prefetch={false}>
                  {copy.next} →
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </>
  );
}
