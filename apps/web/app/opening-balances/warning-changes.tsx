import Link from 'next/link';
import type { Calculation, Issue } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import { openingCopy } from '../../lib/opening-balances';
import { openingDigest } from '../../lib/opening-lot';
import type { OpeningChange } from '../../lib/opening-preview';
import { IssueList } from '../issues';

const pageSize = 10;

// Compare the entire warning, including its source and suggested correction.
// Rank is delivery order only. Match each occurrence at most once.
function differences(current: Issue[], proposed: Issue[]) {
  const available = new Map<string, number>();
  const keys = current.map((item) => {
    const key = openingDigest(item);
    available.set(key, (available.get(key) ?? 0) + 1);
    return key;
  });
  const added = proposed.filter((item) => {
    const key = openingDigest(item);
    const count = available.get(key) ?? 0;
    if (!count) return true;
    available.set(key, count - 1);
    return false;
  });
  const removed = current.filter((_, i) => {
    const key = keys[i]!;
    const count = available.get(key)!;
    if (!count) return false;
    available.set(key, count - 1);
    return true;
  });
  return { removed, added };
}

export function warningPage(current: Issue[], proposed: Issue[], page: number) {
  const { removed, added } = differences(current, proposed);
  const pages = Math.ceil(Math.max(removed.length, added.length) / pageSize);
  const offset = (page - 1) * pageSize;
  const slice = (rows: Issue[]) => ({
    rows: rows.slice(offset, offset + pageSize),
    count: rows.length,
  });
  return { pages, page, current: slice(removed), proposed: slice(added) };
}

export function WarningChanges({
  changes,
  before,
  after,
  id,
  mode,
  lang,
  expanded,
}: {
  changes: ReturnType<typeof warningPage>;
  before: Calculation;
  after: Calculation;
  id: string;
  mode: OpeningChange;
  lang: Lang;
  expanded: boolean;
}) {
  const tr = openingCopy(lang);
  const labels = t(lang).fixes;
  const { pages, page, current, proposed } = changes;
  if (!pages) return before.issues.length ? <p className="small muted">{tr.sameWarnings}</p> : null;
  const href = (issuePage: number) => ({
    pathname: '/opening-balances/' + id + '/preview',
    query: { mode, issuePage, from: before.provenance!.reportId, to: after.provenance!.reportId },
    hash: 'warning-changes',
  });
  function list(title: string, report: Calculation, side: typeof current) {
    if (!side.rows.length) return null;
    const first = (page - 1) * pageSize + 1;
    const last = first + side.rows.length - 1;
    return (
      <section>
        <h3>
          {title} · {side.count > pageSize ? `${first}–${last} / ${side.count}` : side.count}
        </h3>
        <IssueList
          readOnly
          issues={side.rows}
          lang={lang}
          timeZone={report.timeZone}
          transferMatches={report.transferMatches}
          currency={report.reportingCurrency}
        />
        <details>
          <summary>{tr.warningRecords}</summary>
          <pre className="verification-commands small">{JSON.stringify(side.rows, null, 2)}</pre>
        </details>
      </section>
    );
  }
  return (
    <details id="warning-changes" open={expanded}>
      <summary>{tr.warningDiff(current.count, proposed.count)}</summary>
      <p className="muted small">{tr.warningScope}</p>
      {list(tr.onlyCurrent, before, current)}
      {list(tr.onlyProposed, after, proposed)}
      {pages > 1 && (
        <nav className="row" aria-label={tr.warnings}>
          {page > 1 && (
            <Link href={href(page - 1)} prefetch={false}>
              ← {labels.previous}
            </Link>
          )}
          <span>
            {page} / {pages}
          </span>
          {page < pages && (
            <Link href={href(page + 1)} prefetch={false}>
              {labels.next} →
            </Link>
          )}
        </nav>
      )}
    </details>
  );
}
