import Link from 'next/link';
import { dec, ZERO } from '@svdt/domain';
import type { Issue } from '../../lib/api-types';
import { impactMoney, swing } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';

// Filtering preserves the engine's ranking and tie breaks. Never re-sort rounded display amounts.
export function prioritySummary(issues: readonly Issue[]) {
  const top: Issue[] = [];
  let estimated = 0,
    unknown = 0;
  let leading = ZERO,
    remaining = ZERO;
  for (const issue of issues) {
    if (!issue.impactKnown) {
      unknown++;
      continue;
    }
    const amount = dec(swing(issue.impact));
    if (amount.isZero()) continue;
    estimated++;
    if (top.length < 10) {
      top.push(issue);
      leading = leading.plus(amount);
    } else remaining = remaining.plus(amount);
  }
  const total = leading.plus(remaining);
  // Round down so a near miss never claims the 90% target or full coverage.
  const share =
    estimated === 0
      ? null
      : remaining.isZero()
        ? '100'
        : leading
            .times('1000')
            .dividedBy(total)
            .floor()
            .dividedBy('10')
            .clamp('0', '99.9')
            .toFixed();
  return { top, estimated, unknown, leading: leading.toFixed(), total: total.toFixed(), share };
}

type Props = { lang: Lang; currency: string };

export function PriorityDetails({
  summary,
  lang,
  currency,
  unknownHref,
  overview = false,
}: Props & {
  overview?: boolean;
  summary: ReturnType<typeof prioritySummary>;
  unknownHref: string;
}) {
  const copy = t(lang).overview;
  const { top, estimated, unknown, leading, total, share } = summary;
  return (
    <div className="priority-details">
      {share !== null && (
        <>
          {top.length === estimated ? (
            !overview && <p>{copy.covered(estimated, impactMoney(total, currency))}</p>
          ) : (
            <>
              <p>
                {copy.priorityShare(
                  top.length,
                  estimated,
                  impactMoney(leading, currency),
                  impactMoney(total, currency),
                  share,
                )}
              </p>
              <div className="priority-track" aria-hidden="true">
                <span style={{ width: share + '%' }} />
              </div>
            </>
          )}
          <p className="small muted">{copy.impactNote}</p>
        </>
      )}
      {unknown > 0 && (
        <Link href={unknownHref} prefetch={false}>
          {copy.unknownCount(unknown)} →
        </Link>
      )}
    </div>
  );
}

export function Uncertainty({ issues, lang, currency }: Props & { issues: Issue[] }) {
  const tr = t(lang);
  const summary = prioritySummary(issues);
  const { top, total, unknown } = summary;
  return (
    <div className="card priority-card">
      <div className="stat-label">{tr.overview.uncertainty}</div>
      {!issues.length ? (
        <span className="badge good">{tr.overview.allClear}</span>
      ) : (
        <>
          <div className="stat-value">
            {top.length
              ? impactMoney(total, currency)
              : unknown
                ? tr.fixes.unknown
                : tr.fixes.reviewOnly}
          </div>
          <PriorityDetails
            overview
            summary={summary}
            lang={lang}
            currency={currency}
            unknownHref="/fixes?impact=unknown"
          />
          <div className="row">
            {top.length > 0 && (
              <Link href="/fixes?impact=top" prefetch={false}>
                {tr.overview.reviewTop(top.length)} →
              </Link>
            )}
            <Link href="/fixes">
              {tr.nav.fixes} ({issues.length}) →
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
