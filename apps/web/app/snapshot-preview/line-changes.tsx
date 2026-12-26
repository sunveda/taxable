import { dec } from '@svdt/domain';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import Link from 'next/link';
import type { Calculation } from '../../lib/api-types';
import { describeValuation } from '../../lib/describe-valuation';
import { asset, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { previewCopy } from '../../lib/preview-copy';
import type { SnapshotChange } from '../../lib/snapshot-preview';

type Line = Calculation['disposals' | 'income' | 'expenses'][number];
type Change = { current?: Line; proposed?: Line };
const size = 10;

// Sequence numbers alone can be reused when opening lots change a split sale.
function identity(line: Line) {
  const type = 'disposedAt' in line ? 'disposal' : 'receivedAt' in line ? 'income' : 'expense';
  return JSON.stringify([
    type,
    line.eventId,
    line.id,
    line.accountId,
    line.asset,
    'disposedAt' in line ? line.disposedAt : 'receivedAt' in line ? line.receivedAt : line.paidAt,
    'lotId' in line ? line.lotId : null,
  ]);
}

function groupLines(report: Calculation) {
  const groups = new Map<string, Line[]>();
  for (const lines of [report.disposals, report.income, report.expenses]) {
    for (const line of lines) {
      const key = identity(line);
      const group = groups.get(key);
      if (group) group.push(line);
      else groups.set(key, [line]);
    }
  }
  return groups;
}

// Duplicate identities have no reliable pairing. Cancel identical occurrences
// and show any leftovers independently rather than guessing which ones changed.
function unpaired(current: Line[], proposed: Line[]) {
  const remaining = new Map<string, Line[]>();
  const changes: Change[] = [];
  for (const line of proposed) {
    const key = canonicalJson(line);
    const group = remaining.get(key);
    if (group) group.push(line);
    else remaining.set(key, [line]);
  }
  for (const line of current) {
    if (!remaining.get(canonicalJson(line))?.pop()) changes.push({ current: line });
  }
  for (const lines of remaining.values())
    for (const line of lines) changes.push({ proposed: line });
  return changes;
}

export function changedLines(before: Calculation, after: Calculation, page: number) {
  const left = groupLines(before),
    right = groupLines(after);
  const rows: Change[] = [];
  const offset = (page - 1) * size;
  let count = 0;
  function add(change: Change) {
    if (count >= offset && rows.length < size) rows.push(change);
    count++;
  }
  for (const [key, lines] of left) {
    const other = right.get(key);
    right.delete(key);
    if (!other) {
      for (const current of lines) add({ current });
    } else if (lines.length === 1 && other.length === 1) {
      const current = lines[0]!,
        proposed = other[0]!;
      if (canonicalJson(current) !== canonicalJson(proposed)) add({ current, proposed });
    } else {
      for (const change of unpaired(lines, other)) add(change);
    }
  }
  for (const lines of right.values()) for (const proposed of lines) add({ proposed });
  return { rows, count, page, pages: Math.ceil(count / size), offset };
}

function LineValues({
  label,
  line,
  lang,
  currency,
}: {
  label: string;
  line: Line;
  lang: Lang;
  currency: string;
}) {
  const tr = t(lang).report;
  const describe = (source: Parameters<typeof describeValuation>[0]) => (
    <div className="small muted">{describeValuation(source, lang, currency)}</div>
  );
  return (
    <section>
      <h4>{label}</h4>
      <dl>
        <dt>{tr.quantity}</dt>
        <dd>
          {qty(line.quantity)} {asset(line.asset)}
        </dd>
        {'disposedAt' in line ? (
          <>
            <dt>{tr.proceeds}</dt>
            <dd>
              {qty(line.proceeds)}
              {line.proceedsSource && describe(line.proceedsSource)}
            </dd>
            <dt>{tr.sellingCosts}</dt>
            <dd>
              {qty(line.sellingCosts)}
              {line.sellingCostsSource && describe(line.sellingCostsSource)}
            </dd>
            <dt>{tr.costBasis}</dt>
            <dd>{qty(line.costBasis)}</dd>
            <dt>{tr.gain}</dt>
            <dd>{qty(line.gain)}</dd>
          </>
        ) : (
          <>
            <dt>{tr.value}</dt>
            <dd>
              {qty(line.value)}
              {'valueSource' in line && line.valueSource && describe(line.valueSource)}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function difference(current: Line, proposed: Line, lang: Lang) {
  const amount = (line: Line) => ('gain' in line ? line.gain : line.value);
  const delta = dec(amount(proposed)).minus(amount(current));
  const tr = previewCopy(lang);
  return (
    <strong>
      {'gain' in current ? tr.gainChange : tr.valueChange} · {delta.gt(0) ? '+' : ''}
      {qty(delta.toFixed())}
    </strong>
  );
}

export function LineChanges({
  lines,
  lang,
  currency,
  pathname,
  mode,
  from,
  to,
  expanded,
}: {
  lines: ReturnType<typeof changedLines>;
  lang: Lang;
  currency: string;
  pathname: string;
  mode: SnapshotChange;
  from: string;
  to: string;
  expanded: boolean;
}) {
  const tr = previewCopy(lang);
  const nav = t(lang).fixes;
  const { page, pages, count, offset, rows } = lines;
  if (!count) return <p className="small muted">{tr.noLineChanges}</p>;
  const href = (linePage: number) => ({
    pathname,
    query: { mode, linePage, from, to },
    hash: 'line-changes',
  });
  return (
    <details id="line-changes" open={expanded}>
      <summary>
        {tr.lines} · {count}
      </summary>
      <p className="muted small">
        {tr.lineScope} · {currency}
      </p>
      {rows.map(({ current, proposed }, index) => {
        const line = current ?? proposed!;
        const [label, time] =
          'disposedAt' in line
            ? [tr.disposal, line.disposedAt]
            : 'receivedAt' in line
              ? [tr.income, line.receivedAt]
              : [tr.expense, line.paidAt];
        return (
          <article key={offset + index} className="snapshot-line">
            <h3>
              {offset + index + 1}. {label} · {asset(line.asset)} · {line.accountId}
            </h3>
            <p className="small">
              {time} · <code>{line.id}</code>
            </p>
            {current && proposed && (
              <p>
                {difference(current, proposed, lang)} {currency}
              </p>
            )}
            <div className="snapshot-sides">
              {current && (
                <LineValues
                  label={proposed ? tr.current : tr.onlyCurrent}
                  line={current}
                  lang={lang}
                  currency={currency}
                />
              )}
              {proposed && (
                <LineValues
                  label={current ? tr.proposed : tr.onlyProposed}
                  line={proposed}
                  lang={lang}
                  currency={currency}
                />
              )}
            </div>
            <details>
              <summary>{tr.lineRecords}</summary>
              <pre className="verification-commands small">
                {JSON.stringify({ current, proposed }, null, 2)}
              </pre>
            </details>
          </article>
        );
      })}
      {pages > 1 && (
        <nav className="row" aria-label={tr.lines}>
          {page > 1 && (
            <Link href={href(page - 1)} prefetch={false}>
              ← {nav.previous}
            </Link>
          )}
          <span>
            {page} / {pages}
          </span>
          {page < pages && (
            <Link href={href(page + 1)} prefetch={false}>
              {nav.next} →
            </Link>
          )}
        </nav>
      )}
    </details>
  );
}
