import Link from 'next/link';
import type { ComponentProps } from 'react';
import { swing } from '../../lib/format';
import { t } from '../../lib/i18n';
import { IssueList } from '../issues';

export type QueueParams = Record<string, string | string[] | undefined>;
const pageSize = 25;

export function FixQueue({
  params,
  issues,
  ...props
}: Omit<ComponentProps<typeof IssueList>, 'limit'> & { params: QueueParams }) {
  const { fixes: copy, tx } = t(props.lang);
  const impact = ['amount', 'unknown', 'review'].find((value) => value === params.impact);
  const suggestion = ['yes', 'no'].find((value) => value === params.suggestion);
  const filtered = !!(impact || suggestion);
  const matches = issues.filter((issue) => {
    if (suggestion && Boolean(issue.suggestedResolution) !== (suggestion === 'yes')) return false;
    if (!impact) return true;
    if (!issue.impactKnown) return impact === 'unknown';
    return impact === (swing(issue.impact) === '0' ? 'review' : 'amount');
  });
  const requested =
    typeof params.page === 'string' && /^[1-9]\d*$/.test(params.page) ? Number(params.page) : 1;
  // A correction or a year change can remove the previous last page.
  const page = Math.min(
    Number.isSafeInteger(requested) ? requested : 1,
    Math.max(1, Math.ceil(matches.length / pageSize)),
  );
  const start = (page - 1) * pageSize;
  const shown = matches.slice(start, start + pageSize);
  function href(target: number) {
    const query = new URLSearchParams();
    if (impact) query.set('impact', impact);
    if (suggestion) query.set('suggestion', suggestion);
    if (target > 1) query.set('page', String(target));
    return query.size ? '/fixes?' + query : '/fixes';
  }

  if (!issues.length) return <p className="empty">{copy.empty}</p>;
  return (
    <>
      <form className="row" method="get" action="/fixes" key={href(page)}>
        <label>
          {copy.impact}
          <select name="impact" defaultValue={impact ?? ''}>
            <option value="">{copy.allImpacts}</option>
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
        {filtered && <Link href="/fixes">{tx.clearFilters}</Link>}
      </form>
      {shown.length === 0 ? (
        <p className="empty">{copy.noMatches}</p>
      ) : (
        <>
          <p className="small muted">
            {copy.range(start + 1, start + shown.length, matches.length, issues.length)}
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
