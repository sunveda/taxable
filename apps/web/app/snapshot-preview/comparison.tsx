import { dec } from '@svdt/domain';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { snapshotIdPattern, type Summary } from '../../lib/api-types';
import { money, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { openingCopy } from '../../lib/opening-balances';
import { previewSnapshot, type SnapshotKind } from '../../lib/snapshot-preview';
import { priceCopy } from '../../lib/price-snapshots';
import { previewCopy } from '../../lib/preview-copy';
import { confirmPriceChange } from '../price-snapshots/actions';
import { getSession } from '../../lib/session';
import { issueTypes } from '../fixes/issue-types';
import { SnapshotForm } from '../snapshot-form';
import { changedLines, LineChanges } from './line-changes';
import { warningPage, WarningChanges } from './warning-changes';
import { confirmOpeningChange } from '../opening-balances/actions';

function amounts(summary: Summary, lang: Lang, exact = false): [string, string][] {
  const { overview: labels, report } = t(lang);
  if (summary.model === 'us_capital_gains') {
    return [
      [labels.usShort, exact ? summary.shortTerm.gain : summary.form8949Totals.partI.gain],
      [labels.usLong, exact ? summary.longTerm.gain : summary.form8949Totals.partII.gain],
      [labels.usIncome, exact ? summary.ordinaryIncome : summary.reportedOrdinaryIncome],
    ];
  }

  // Compare each result from the engine. A loss crossing zero changes the
  // taxable amount by less than the full change in the signed difference.
  const values = exact ? summary : summary.reported;
  const rows: [string, string][] = [
    [report.yenPrint.difference, values.miscellaneousIncome],
    [report.yenPrint.taxable, values.taxableMiscellaneousIncome],
  ];
  if (!exact) {
    rows.push(
      [labels.revenue, summary.reported.revenue],
      [labels.expenses, summary.reported.necessaryExpenses],
    );
  }
  return rows;
}

export type PreviewProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
export async function renderSnapshotPreview(
  kind: SnapshotKind,
  { params, searchParams }: PreviewProps,
) {
  const { id } = await params;
  const { mode, issuePage, linePage, from, to } = await searchParams;
  if (!snapshotIdPattern.test(id) || (mode !== 'apply' && mode !== 'clear')) notFound();
  const { lang } = await getSession();
  const prices = kind === 'prices';
  const root = prices ? '/price-snapshots/' : '/opening-balances/';
  const pathname = root + id + '/preview';
  const input = prices ? priceCopy(lang) : openingCopy(lang);
  const tr = { ...previewCopy(lang), ...input };
  const labels = t(lang);
  const back = <Link href={root + id}>{tr.title}</Link>;
  const review = await previewSnapshot(kind, id, mode).catch(() => null);
  if (!review)
    return (
      <>
        {back}
        <p role="alert">{tr.previewError}</p>
      </>
    );
  const { session, before, after, current, proposed, currency, beforeId, afterId } = review;
  const submit = prices ? confirmPriceChange : confirmOpeningChange;
  const action = mode === 'clear' ? input.clear : 'select' in input ? input.select : input.apply;
  const label = prices ? action : action + ' ' + currency;
  const requested = issuePage ?? linePage;
  const paged = requested !== undefined || from !== undefined || to !== undefined;
  const page =
    typeof requested === 'string' && /^[1-9]\d*$/.test(requested) ? Number(requested) : NaN;
  const stale = (
    <>
      <Link href={pathname + '?mode=' + mode} prefetch={false}>
        {tr.refreshPreview}
      </Link>
      <p role="alert">{tr.previewStale}</p>
    </>
  );
  if (
    paged &&
    ((linePage !== undefined && issuePage !== undefined) ||
      !Number.isSafeInteger(page) ||
      from !== beforeId ||
      to !== afterId)
  )
    return stale;
  const changes = warningPage(before.issues, after.issues, issuePage !== undefined ? page : 1);
  const lines = changedLines(before, after, linePage !== undefined ? page : 1);
  if (paged && page > (linePage !== undefined ? lines.pages : changes.pages)) return stale;
  function financialRows(exact: boolean) {
    const next = amounts(after.summary, lang, exact);
    return amounts(before.summary, lang, exact).map(([label, value], i) =>
      row(label, value, next[i]![1], exact ? 'exact' : 'reported'),
    );
  }
  const groups = issueTypes(before.issues, lang);
  const pending = issueTypes(after.issues, lang);
  const categories = new Map([...groups, ...pending].map(({ kind, label }) => [kind, label]));
  function row(label: string, from: string, to: string, format: 'reported' | 'exact' | 'count') {
    const delta = dec(to).minus(from);
    const display = (value: string, sign = false) =>
      format === 'reported'
        ? money(value, currency, { sign })
        : (sign && dec(value).gt(0) ? '+' : '') + qty(value);
    const values = [
      [tr.current, display(from)],
      [tr.proposed, display(to)],
      [tr.change, display(delta.toFixed(), true)],
    ] as const;
    const width = Math.max(...values.map(([, value]) => value.length));
    return (
      <div className="opening-metric" key={label}>
        <h3>{label}</h3>
        <dl className={width > 13 ? 'opening-wide' : width > 7 ? 'opening-stack' : undefined}>
          {values.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }
  return (
    <div className="opening-preview">
      {back}
      <h1>{tr.previewTitle}</h1>
      <p>
        {labels.jurisdiction[session.jurisdiction]} · {session.taxYear} ·{' '}
        {labels.method[session.method]} · {currency}
      </p>
      <p>{tr.unchanged}</p>
      <section className="card">
        <h2>{tr.figures}</h2>
        {financialRows(false)}
        <details>
          <summary>
            {tr.unrounded} · {currency}
          </summary>
          <p className="muted small">{currency === 'USD' ? tr.roundingUS : tr.roundingJP}</p>
          {financialRows(true)}
        </details>
        <LineChanges
          lines={lines}
          lang={lang}
          currency={currency}
          pathname={pathname}
          mode={mode}
          from={beforeId}
          to={afterId}
          expanded={linePage !== undefined}
        />
      </section>
      <section className="card">
        <h2>{tr.warnings}</h2>
        {row(tr.total, String(before.issues.length), String(after.issues.length), 'count')}
        {Array.from(categories, ([kind, label]) =>
          row(
            label,
            String(groups.find((g) => g.kind === kind)?.count ?? 0),
            String(pending.find((g) => g.kind === kind)?.count ?? 0),
            'count',
          ),
        )}
        <WarningChanges
          changes={changes}
          before={before}
          after={after}
          pathname={pathname}
          mode={mode}
          lang={lang}
          expanded={issuePage !== undefined}
        />
        {after.issues.length > 0 && <p className="notice warn">{tr.remaining}</p>}
      </section>
      <details className="card">
        <summary>{tr.inputDetails}</summary>
        {(
          [
            [tr.current, current, beforeId],
            [tr.proposed, proposed, afterId],
          ] as const
        ).map(([name, selection, report]) => (
          <section key={name}>
            <h3>{name}</h3>
            <p>
              {selection ? (
                <Link prefetch={false} href={root + selection}>
                  <code>{selection}</code>
                </Link>
              ) : (
                tr.noSelection
              )}
            </p>
            <p>
              {tr.reportId} · <code>{report}</code>
            </p>
          </section>
        ))}
      </details>
      <SnapshotForm
        label={label}
        failureMessage={tr.previewError}
        submitAction={submit.bind(null, id, mode, beforeId, afterId)}
      >
        <p>{tr.scope}</p>
      </SnapshotForm>
    </div>
  );
}
