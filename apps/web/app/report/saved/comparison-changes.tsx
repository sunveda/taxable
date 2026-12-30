import {
  selectFigure,
  selectFormTotal,
  selectRecordTotal,
  usTermBuckets,
} from '@svdt/tax-engine/figure-path';
import { Decimal, isTimeZone } from '@svdt/domain';
import { getRulePack, jp, resolveTimeZone, us } from '@svdt/rule-packs';
import Link from 'next/link';
import { money, qty } from '../../../lib/format';
import {
  amountAnchor,
  comparisonToken,
  correctionAnchor,
  issueAnchor,
  reportedYenField,
} from './comparison-return';
import {
  snapshotIdPattern,
  type ComparedPeriod,
  type SavedReportComparison,
} from '../../../lib/api-types';
import { correctionReason, t, type Lang } from '../../../lib/i18n';
import { issueLabel } from '../../fixes/issue-types';
import type { Session } from '../../../lib/session';
import { copy } from '../identify/copy';

// Two signed 60-digit amounts can differ by 61 digits. Use only the reported
// integers here, without recalculating any tax or rounding the inputs again.
const ExactYen = Decimal.clone({ precision: 61 });

function wholeYen(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{1,60}$/.test(value);
}

function comparedYen(
  periods: SavedReportComparison['periods'],
  row: SavedReportComparison['changes'][number],
) {
  const field = reportedYenField(row.path);
  if (row.change !== 'modified' || !field || !wholeYen(row.before) || !wholeYen(row.after)) return;
  const { before, after } = periods ?? {};
  if (
    before?.jurisdiction !== 'jp' ||
    after?.jurisdiction !== 'jp' ||
    before.reportingCurrency !== 'JPY' ||
    after.reportingCurrency !== 'JPY' ||
    before.timeZone !== jp.defaultTimeZone ||
    after.timeZone !== jp.defaultTimeZone ||
    !Number.isInteger(before.taxYear) ||
    before.taxYear !== after.taxYear ||
    before.taxYear < jp.supportedYears.from ||
    before.taxYear > jp.supportedYears.to
  )
    return;
  const difference = new ExactYen(row.after).minus(row.before);
  return {
    field,
    year: before.taxYear,
    before: money(row.before, 'JPY'),
    after: money(row.after, 'JPY'),
    delta: money(difference.toFixed(), 'JPY', { sign: true }),
  };
}

// Same input bounds as the unrounded US ledger. Allow a carry when
// subtracting two values with 60 integer and 120 fractional digits.
const ExactUSAmount = Decimal.clone({ precision: 181 });

function usAmountString(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{1,60}(?:\.\d{1,120})?$/.test(value);
}

function comparedUSAmount(
  periods: SavedReportComparison['periods'],
  row: SavedReportComparison['changes'][number],
) {
  const { before, after } = periods ?? {};
  if (before?.jurisdiction !== 'us' || after?.jurisdiction !== 'us' || row.change !== 'modified')
    return;
  const rounded = row.path === '/summary/reportedOrdinaryIncome';
  const total = selectRecordTotal(rounded ? '/summary/ordinaryIncome' : row.path);
  if (
    (total?.kind !== 'us_term_total' && total?.kind !== 'us_ordinary_income') ||
    !usAmountString(row.before) ||
    !usAmountString(row.after) ||
    before.reportingCurrency !== 'USD' ||
    after.reportingCurrency !== 'USD' ||
    typeof before.timeZone !== 'string' ||
    before.timeZone !== after.timeZone ||
    !isTimeZone(before.timeZone) ||
    !Number.isInteger(before.taxYear) ||
    before.taxYear !== after.taxYear ||
    before.taxYear < us.supportedYears.from ||
    before.taxYear > us.supportedYears.to
  )
    return;
  const left = new ExactUSAmount(row.before);
  const right = new ExactUSAmount(row.after);
  // Read the two persisted figures independently. Rounding the difference
  // would give a different answer when only one total crosses a cent.
  if (rounded && Math.max(left.dp(), right.dp()) > us.reportRounding.decimalPlaces) return;
  const difference = right.minus(left);
  const source =
    total.kind === 'us_term_total'
      ? { bucket: total.bucket, field: total.field }
      : { bucket: 'income' as const, rounded };
  return {
    ...source,
    year: before.taxYear,
    zone: before.timeZone,
    before: qty(row.before) + ' USD',
    after: qty(row.after) + ' USD',
    delta: (difference.gt(0) ? '+' : '') + qty(difference.toFixed()) + ' USD',
  };
}

function periodLabel(period: ComparedPeriod | null | undefined, lang: Lang) {
  if (!period) return '';
  const labels = t(lang);
  return (
    ' · ' +
    [
      labels.jurisdiction[period.jurisdiction],
      labels.yearLabel(period.taxYear),
      period.timeZone,
      period.reportingCurrency,
    ]
      .filter(Boolean)
      .join(' · ')
  );
}

export function ComparisonReports({
  workspace,
  offset = '0',
  replay = false,
  history,
  expandIssues = false,
  result,
  savedAfter,
  lang,
}: {
  workspace?: Pick<Session, 'jurisdiction' | 'taxYear' | 'timeZone'>;
  offset?: string;
  replay?: boolean;
  history?: string;
  expandIssues?: boolean;
  result: SavedReportComparison;
  savedAfter: boolean;
  lang: Lang;
}) {
  const labels = t(lang);
  const tr = labels.report;
  const q = result.issueCounts;
  const { before, after } = result.periods ?? {};
  // Resolve defaults only for the live workspace. Older snapshots can lack a zone.
  const workspaceZone =
    workspace && resolveTimeZone(getRulePack(workspace.jurisdiction), workspace.timeZone);
  const differs =
    workspace &&
    [before, after].some(
      (period) =>
        period &&
        (period.jurisdiction !== workspace.jurisdiction ||
          period.taxYear !== workspace.taxYear ||
          (period.timeZone && period.timeZone !== workspaceZone && isTimeZone(period.timeZone))),
    );
  return (
    <>
      {differs && (
        <p className="notice workspace-difference">
          <strong>
            {[
              labels.activeWorkspace,
              labels.jurisdiction[workspace.jurisdiction],
              labels.yearLabel(workspace.taxYear),
              workspaceZone,
            ].join(' · ')}
          </strong>
          {tr.comparisonPeriods}
        </p>
      )}
      <dl className="report-download">
        <dt>
          {tr.beforeReport}
          {periodLabel(before, lang)}
        </dt>
        <dd>
          <a href={'/report/saved/' + result.before + '/download'}>
            <code>{result.before}</code>
          </a>
        </dd>
        <dt>
          {savedAfter ? tr.afterReport : tr.previewAfter}
          {periodLabel(after, lang)}
        </dt>
        <dd>
          {savedAfter ? (
            <a href={'/report/saved/' + result.after + '/download'}>
              <code>{result.after}</code>
            </a>
          ) : (
            <code>{result.after}</code>
          )}
        </dd>
      </dl>
      {before && after && (
        <>
          {(before.jurisdiction !== after.jurisdiction || before.taxYear !== after.taxYear) && (
            <p className="notice warn">{tr.periodChanged}</p>
          )}
          {before.timeZone && after.timeZone && before.timeZone !== after.timeZone && (
            <p className="notice warn">{tr.zoneChanged}</p>
          )}
          {before.reportingCurrency &&
            after.reportingCurrency &&
            before.reportingCurrency !== after.reportingCurrency && (
              <p className="notice warn">{tr.currencyChanged}</p>
            )}
        </>
      )}
      {q && (
        <section aria-label={tr.issueComparison}>
          <h3>{tr.issueComparison}</h3>
          <p>{tr.issuePresence(q.beforeOnly, q.both, q.afterOnly)}</p>
          <p>{tr.issueUnknown(q.unknownBefore, q.unknownAfter)}</p>
          {q.both > 0 && <p>{tr.issueTransitions(q.becameKnown, q.becameUnknown)}</p>}
          {q.beforeOnly > 0 && <p className="notice warn">{tr.issueCaution}</p>}
          {result.issueChanges?.length ? (
            <details open={expandIssues}>
              <summary>{tr.issueChangedRows}</summary>
              <p>{tr.issueSample}</p>
              <ul className="figure-id">
                {result.issueChanges.map(({ kind, asset, eventIds, before, after }) => (
                  <li key={before?.rank + '-' + after?.rank}>
                    <strong>
                      {issueLabel(kind, lang)}
                      {asset && ' · ' + asset}
                    </strong>
                    {eventIds.length > 0 && (
                      <div>
                        <code>{eventIds.join(' · ')}</code>
                      </div>
                    )}
                    {(['before', 'after'] as const).map((side) => {
                      const point = side === 'before' ? before : after;
                      if (!point) return null;
                      const saved = side === 'before' || savedAfter;
                      const token = comparisonToken(
                        savedAfter ? side : replay ? 'replay' : 'preview',
                        side === 'before' ? result.after : result.before,
                        offset,
                        false,
                        history,
                      );
                      const name =
                        side === 'before'
                          ? tr.beforeReport
                          : savedAfter
                            ? tr.afterReport
                            : tr.previewAfter;
                      const label =
                        name +
                        ' #' +
                        point.rank +
                        ' · ' +
                        (point.impactKnown ? tr.issueKnown : t(lang).fixes.unknown);
                      return (
                        <div key={side}>
                          {saved ? (
                            <Link
                              prefetch={false}
                              id={issueAnchor(side, point.rank)}
                              href={{
                                pathname: '/report/saved/' + result[side] + '/issues',
                                query: { rank: point.rank, fromIssue: point.rank + ':' + token },
                              }}
                            >
                              {label}
                            </Link>
                          ) : (
                            label
                          )}
                        </div>
                      );
                    })}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      )}
    </>
  );
}

function CorrectionChanges({
  expanded,
  token,
  result,
  savedAfter,
  lang,
}: {
  result: SavedReportComparison;
  savedAfter: boolean;
  lang: Lang;
  expanded: boolean;
  token: (side: 'before' | 'after') => string;
}) {
  const outcomes = result.correctionOutcomes;
  if (!outcomes) return null;
  const { report: tr, fixes } = t(lang);
  const total = outcomes.added + outcomes.removed + outcomes.changed;
  return (
    <section className="card">
      <h2>{tr.outcomeTitle}</h2>
      <p>
        {total
          ? tr.outcomeCounts(outcomes.added, outcomes.removed, outcomes.changed)
          : tr.outcomesSame}
      </p>
      <p className="small muted">{tr.outcomeScope}</p>
      {total > 0 && (
        <details open={expanded}>
          <summary>{tr.showOutcomes(outcomes.rows.length, total)}</summary>
          <ol className="correction-history" role="list">
            {outcomes.rows.map((row) => (
              <li key={JSON.stringify([row.overrideId, row.eventId])}>
                <div>
                  <strong>{tr.correctionId}</strong> · <code>{row.overrideId}</code>
                  <div className="small muted">
                    {fixes.event} · <code>{row.eventId}</code>
                  </div>
                </div>
                <dl className="outcome-pair">
                  {(['before', 'after'] as const).map((side) => {
                    const outcome = row[side];
                    const saved = side === 'before' || savedAfter;
                    const matched = outcome?.reason === 'matched_transfer_source';
                    return (
                      <div key={side}>
                        <dt className="small muted">
                          {side === 'before' ? tr.beforeValue : tr.afterValue}
                        </dt>
                        <dd>
                          {outcome ? (
                            <>
                              <strong>
                                {fixes.status[matched ? 'not_applicable' : outcome.status]}
                              </strong>
                              {outcome.reason && (
                                <div className="small">
                                  {matched
                                    ? fixes.matchedSourceCorrection(row.eventId)
                                    : correctionReason(lang, outcome.reason)}
                                </div>
                              )}
                              {outcome.details && saved && (
                                <Link
                                  id={correctionAnchor(side, {
                                    id: row.overrideId,
                                    eventId: row.eventId,
                                  })}
                                  prefetch={false}
                                  href={{
                                    pathname: '/report/saved/' + result[side] + '/figures',
                                    query: { correction: row.overrideId, outcome: token(side) },
                                    hash: 'linked-corrections',
                                  }}
                                >
                                  {tr.correctionDetails} ·{' '}
                                  {side === 'before' ? tr.beforeValue : tr.afterValue}
                                </Link>
                              )}
                            </>
                          ) : (
                            <em>{tr.absent}</em>
                          )}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </li>
            ))}
          </ol>
          {outcomes.rows.length < total && (
            <p>{savedAfter ? tr.allOutcomes : tr.previewOutcomes}</p>
          )}
        </details>
      )}
    </section>
  );
}

const pageSize = 50;
const changePattern = '[1-9][0-9]{0,9}';
const validChange = new RegExp('^' + changePattern + '$');

// A jump is one-based and mutually exclusive with the API's zero-based offset.
export function comparisonOffset(offset: unknown, change: unknown) {
  if (change !== undefined) {
    if (offset !== undefined || typeof change !== 'string' || !validChange.test(change)) return;
    return String(Math.floor((Number(change) - 1) / pageSize) * pageSize);
  }
  if (offset === undefined) return '0';
  if (typeof offset === 'string' && /^(0|[1-9][0-9]{0,9})$/.test(offset)) return offset;
}

export function ComparisonChanges({
  selectedChange = 0,
  expandOutcomes = false,
  result,
  lang,
  pathname,
  query,
  offset,
  savedAfter,
}: {
  result: SavedReportComparison;
  lang: Lang;
  pathname: string;
  query: Record<string, string>;
  expandOutcomes?: boolean;
  selectedChange?: number;
  offset: string;
  savedAfter: boolean;
}) {
  const strings = t(lang);
  const tr = strings.report;
  const labels = copy(lang);
  const start = Number(offset);
  const count = result.changes.length;
  const missed = selectedChange > 0 && (selectedChange <= start || selectedChange > start + count);
  const last = Math.floor((result.totalChanges - 1) / pageSize) * pageSize;
  const beyondLastPage = start >= result.totalChanges;
  function pageLink(target: number, text: string) {
    // A native fragment navigation moves keyboard focus off the old pager,
    // including when the previous URL already had the same fragment.
    const params = new URLSearchParams({ ...query, offset: String(target) });
    return <a href={pathname + '?' + params + '#changed-outputs'}>{text}</a>;
  }
  const pages =
    result.totalChanges > 0 && (start > 0 || result.nextOffset !== null) ? (
      <nav className="comparison-pages" aria-labelledby="changed-outputs">
        {!beyondLastPage && start > pageSize && pageLink(0, tr.firstChanges)}{' '}
        {!beyondLastPage &&
          start > 0 &&
          pageLink(Math.max(0, start - pageSize), tr.previousChanges)}{' '}
        {result.nextOffset !== null && pageLink(result.nextOffset, tr.nextChanges)}{' '}
        {(beyondLastPage || (result.nextOffset !== null && result.nextOffset < last)) &&
          pageLink(last, tr.lastChanges)}
      </nav>
    ) : null;
  function token(side: 'before' | 'after', rounded = false) {
    return comparisonToken(
      savedAfter ? side : query.lots === 'saved' ? 'replay' : 'preview',
      side === 'before' ? result.after : result.before,
      offset,
      rounded,
      query.history,
    );
  }
  const yenNames = {
    revenue: strings.overview.revenue,
    necessaryExpenses: strings.overview.expenses,
    miscellaneousIncome: tr.yenPrint.difference,
    taxableMiscellaneousIncome: tr.yenPrint.taxable,
  };
  // Keep the same absolute change number for both directions, including a selected row.
  const amounts = result.changes.map((row, index) => {
    const yen = comparedYen(result.periods, row);
    return yen && { ...yen, position: start + index + 1 };
  });
  const shortcuts = amounts.filter((amount) => amount !== undefined);
  const usAmounts = result.changes.map((row, index) => {
    const amount = comparedUSAmount(result.periods, row);
    if (!amount) return;
    if (amount.bucket === 'income') {
      const label = amount.rounded ? tr.afterRounding : tr.beforeRounding;
      return {
        ...amount,
        label,
        name: tr.ordinaryIncome + ' · ' + label,
        position: start + index + 1,
      };
    }
    const { bucket, field } = amount;
    const label = field === 'proceeds' ? tr.savedGrossProceeds : tr[field];
    const name =
      field === 'gain'
        ? bucket === 'shortTerm'
          ? strings.overview.usShort
          : strings.overview.usLong
        : tr.usTerm[bucket] + ' · ' + label;
    return { ...amount, label, name, position: start + index + 1 };
  });
  function rowHeading(
    path: string,
    yen: (typeof amounts)[number],
    usAmount: (typeof usAmounts)[number],
  ) {
    if (usAmount) {
      const { name, position } = usAmount;
      return (
        <>
          <span id={'us-change-' + position} tabIndex={-1} className="comparison-amount-name">
            {usAmount.bucket === 'income' ? name : name + ' · ' + tr.beforeRounding}
          </span>
          <span className="comparison-amount-period">
            {[strings.jurisdiction.us, strings.yearLabel(usAmount.year), usAmount.zone, 'USD'].join(
              ' · ',
            )}
          </span>
          <code className="comparison-amount-path">{path}</code>
        </>
      );
    }
    if (!yen) return <code>{path}</code>;
    return (
      <>
        <span id={'yen-change-' + yen.position} tabIndex={-1} className="comparison-amount-name">
          {yenNames[yen.field]}
        </span>
        <span className="comparison-amount-period">
          {[strings.jurisdiction.jp, strings.yearLabel(yen.year), 'JPY'].join(' · ')}
        </span>
        <code className="comparison-amount-path">
          {path.slice(0, -yen.field.length)}
          <wbr />
          {yen.field}
        </code>
      </>
    );
  }
  function value(side: 'before' | 'after', path: string, amount: unknown, formatted?: string) {
    const id = side === 'before' ? result.before : savedAfter ? result.after : undefined;
    const raw = JSON.stringify(amount);
    if (amount !== null && typeof amount === 'object' && raw.length > 160) {
      const label = Array.isArray(amount)
        ? tr.listItems(amount.length)
        : tr.recordFields(Object.keys(amount).length);
      return (
        <details className="comparison-json">
          <summary
            aria-label={[label, side === 'before' ? tr.beforeValue : tr.afterValue, path].join(
              ' · ',
            )}
          >
            {label}
          </summary>
          <code>{JSON.stringify(amount, null, 2)}</code>
        </details>
      );
    }
    const text = formatted ? (
      <>
        <span className={reportedYenField(path) ? 'comparison-yen-value' : 'comparison-us-value'}>
          {formatted}
        </span>
        <code>{raw}</code>
      </>
    ) : (
      <code>{raw}</code>
    );
    if (!id || typeof amount !== 'string') return text;
    const field = reportedYenField(path);
    if (field) {
      const period = result.periods?.[side];
      if (
        period?.jurisdiction !== 'jp' ||
        period.reportingCurrency !== 'JPY' ||
        !snapshotIdPattern.test(id) ||
        !wholeYen(amount)
      )
        return text;
      const params = new URLSearchParams({ path, comparison: token(side) });
      return (
        <a
          id={amountAnchor(side, path)}
          href={'/report/saved/' + id + '/yen-print?' + params + '#yen-' + field}
          aria-label={[
            side === 'before' ? tr.beforeValue : tr.afterValue,
            yenNames[field],
            ...(formatted ? [formatted] : []),
            amount,
            tr.yenPrint.title,
          ].join(' · ')}
        >
          {text}
        </a>
      );
    }
    const roundedIncome = path === '/summary/reportedOrdinaryIncome';
    const evidencePath = roundedIncome ? '/summary/ordinaryIncome' : path;
    if (
      !selectFigure(evidencePath) &&
      !selectFormTotal(evidencePath) &&
      !selectRecordTotal(evidencePath)
    )
      return text;
    const comparison = token(side, roundedIncome);
    return (
      <Link
        id={amountAnchor(side, path)}
        prefetch={false}
        href={{
          pathname: '/report/saved/' + id + '/figures',
          query: { path: evidencePath, comparison },
          hash: roundedIncome ? 'reported-ordinary-income' : '',
        }}
      >
        {text}
      </Link>
    );
  }
  return (
    <>
      <h2>{tr.inputsChanged}</h2>
      {result.lotSelections && (
        <p>
          {labels.count} · {result.lotSelections.before} → {result.lotSelections.after}.{' '}
          {result.lotSelections.unchanged ? labels.equal : labels.different}
        </p>
      )}
      {result.changedInputs.length ? (
        <ul>
          {result.changedInputs.map((input) => (
            <li key={input}>{tr.inputs[input]}</li>
          ))}
        </ul>
      ) : (
        <p>{tr.unchangedInputs}</p>
      )}
      <CorrectionChanges
        expanded={expandOutcomes}
        token={token}
        result={result}
        savedAfter={savedAfter}
        lang={lang}
      />
      <h2 id="changed-outputs" tabIndex={-1}>
        {count > 0 && count < result.totalChanges
          ? tr.changedOutputRange(start + 1, start + count, result.totalChanges)
          : tr.changedOutputs(result.totalChanges)}
      </h2>
      {result.totalChanges > pageSize && (
        <form action={pathname + '#selected-change'} method="get" className="row change-jump">
          {Object.entries(query).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label>
            {tr.changeNumber(result.totalChanges)}
            <input type="text" name="change" inputMode="numeric" pattern={changePattern} required />
          </label>
          <button type="submit">{tr.goToChange}</button>
        </form>
      )}
      {missed && (
        <p id="selected-change" tabIndex={-1} role="alert">
          {tr.changeMissing}
        </p>
      )}
      {shortcuts.length > 0 && (
        <nav className="yen-jumps" aria-labelledby="yen-changes">
          <h3 id="yen-changes">
            {tr.yenChangesHere + ' · ' + strings.yearLabel(shortcuts[0]!.year)}
          </h3>
          <p>{tr.afterMinusBefore}</p>
          <ul>
            {shortcuts.map(({ position, field, delta }) => (
              <li key={position}>
                <a id={'yen-shortcut-' + position} href={'#yen-change-' + position}>
                  <span>{yenNames[field]}</span> <strong>{delta}</strong>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {[...usTermBuckets, 'income' as const].map((bucket) => {
        const entries = usAmounts.flatMap((entry) => (entry?.bucket === bucket ? [entry] : []));
        const first = entries[0];
        if (!first) return null;
        const heading = 'us-changes-' + bucket;
        const title = bucket === 'income' ? tr.ordinaryIncome : tr.usTerm[bucket];
        return (
          <nav key={bucket} className="us-jumps" aria-labelledby={heading}>
            <h3 id={heading}>{title + ' · ' + tr.usChangesHere}</h3>
            <p>
              {[
                strings.yearLabel(first.year),
                first.zone,
                ...(bucket === 'income' ? [] : [tr.beforeRounding]),
                tr.afterMinusBefore,
              ].join(' · ')}
            </p>
            <ul>
              {entries.map(({ position, label, delta }) => (
                <li key={position}>
                  <a
                    id={'us-shortcut-' + position}
                    href={'#us-change-' + position}
                    aria-label={[label, title, tr.afterMinusBefore, delta].join(' · ')}
                  >
                    <span>{label}</span> <strong>{delta}</strong>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        );
      })}
      {count > 1 && pages}
      {result.changes.length ? (
        <div className="table-wrap comparison-table">
          <table role="table" aria-labelledby="changed-outputs">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">
                  {tr.path}
                </th>
                <th role="columnheader" scope="col">
                  {tr.beforeValue}
                </th>
                <th role="columnheader" scope="col">
                  {tr.afterValue}
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {result.changes.map((change, index) => {
                const yen = amounts[index];
                const usAmount = usAmounts[index];
                const amount = yen ?? usAmount;
                return (
                  <tr key={change.path} role="row">
                    <th
                      scope="row"
                      role="rowheader"
                      {...(start + index + 1 === selectedChange && {
                        id: 'selected-change',
                        tabIndex: -1,
                      })}
                    >
                      {result.totalChanges > pageSize && (
                        <span className="change-position">#{start + index + 1} </span>
                      )}
                      {rowHeading(change.path, yen, usAmount)}
                    </th>
                    <td role="cell">
                      <span className="comparison-label" aria-hidden="true">
                        {tr.beforeValue}
                      </span>
                      {change.change === 'added' ? (
                        <em>{tr.absent}</em>
                      ) : (
                        value('before', change.path, change.before, amount?.before)
                      )}
                    </td>
                    <td role="cell">
                      <span className="comparison-label" aria-hidden="true">
                        {tr.afterValue}
                      </span>
                      {change.change === 'removed' ? (
                        <em>{tr.absent}</em>
                      ) : (
                        value('after', change.path, change.after, amount?.after)
                      )}
                      {amount && (
                        <span className="comparison-delta">
                          {tr.afterMinusBefore + ' · ' + amount.delta}
                        </span>
                      )}
                      {usAmount && (
                        <a
                          className="us-return"
                          href={'#us-shortcut-' + usAmount.position}
                          aria-label={tr.backToUSChanges + ' · ' + usAmount.name}
                        >
                          {tr.backToUSChanges}
                        </a>
                      )}
                      {yen && (
                        <a
                          className="yen-return"
                          aria-label={tr.backToYenChanges + ' · ' + yenNames[yen.field]}
                          href={'#yen-shortcut-' + yen.position}
                        >
                          {tr.backToYenChanges}
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{result.totalChanges ? tr.noPage : tr.noChanges}</p>
      )}
      {pages}
    </>
  );
}
