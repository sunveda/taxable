import type { Calculation } from '../../../../../lib/api-types';
import type { Lang } from '../../../../../lib/i18n';
import { brokerCopy } from '../../../../broker-statements/copy';
import { worksheetCopy } from '../../../../broker-statements/unreported/copy';
import { StatementLink } from './statement-source';
import { SaleLink } from './sale-link';
import { scheduleCopy } from './copy';
import { pageSize, pageStart, type Selection } from './contributors';

type Group = {
  key: string;
  label: string;
  statement: boolean;
  sources: (string | number)[];
};

// Called after scheduleReview verifies the assignment. Only expose an allowlisted
// status and a source reference. Never pass confirmation keys to the browser.
export function exclusionGroups(report: Calculation, lang: Lang) {
  const statement = brokerCopy(lang).statuses;
  const account = worksheetCopy(lang);
  const copy = scheduleCopy(lang);
  const groups = new Map<string, Group>();
  function add(isStatement: boolean, reason: string, label: string, source: string | number) {
    const key = (isStatement ? 'statement-' : 'account-') + reason;
    let group = groups.get(key);
    if (!group) {
      group = { key, label, statement: isStatement, sources: [] };
      groups.set(key, group);
    }
    group.sources.push(source);
  }
  for (const row of report.reconciliation?.form8949Worksheet?.entries ?? []) {
    if (row.status !== 'needs_review') continue;
    switch (row.reason) {
      case 'unresolved_match':
      case 'engine_issue':
      case 'holding_period':
      case 'basis_reporting_unknown':
      case 'reported_basis_missing':
      case 'proceeds_difference':
        add(true, row.reason, statement[row.reason], row.sourceLine);
        break;
      default:
        add(true, 'unknown', copy.unknownReason, row.sourceLine);
    }
  }
  for (const row of report.unreportedSalesWorksheet?.entries ?? []) {
    if (row.status === 'draft') continue;
    if (row.status === 'reported' || row.status === 'awaiting_confirmation') {
      add(false, row.status, account[row.status], row.disposalId);
    } else if (
      row.reason === 'statement_match' ||
      row.reason === 'holding_period' ||
      row.reason === 'engine_issue'
    ) {
      add(false, row.reason, account[row.reason], row.disposalId);
    } else {
      add(false, 'unknown', copy.unknownReason, row.disposalId);
    }
  }
  return Array.from(groups.values());
}

// The same sale can be on a statement and excluded from the account list.
// Return to the requested side of that comparison using only the saved data.
export function exclusionReturn(report: Calculation, groups: Group[], selection: Selection) {
  const { excludedSale, group, offset, sale } = selection;
  if (excludedSale === undefined) return selection;
  if (
    typeof excludedSale !== 'string' ||
    !/^(0|[1-9]\d{0,8})$/.test(excludedSale) ||
    group !== undefined ||
    offset !== undefined ||
    sale !== undefined
  )
    return null;
  const source = report.disposals[Number(excludedSale)]?.id;
  if (!source) return null;
  for (const reason of groups) {
    if (reason.statement) continue;
    const index = reason.sources.indexOf(source);
    if (index >= 0)
      return { group: reason.key, offset: String(Math.floor(index / pageSize) * pageSize) };
  }
  return null;
}

const target = (group: Group, offset = 0) =>
  '?group=' + group.key + '&offset=' + offset + '#schedule-items';

export function ExclusionLinks({
  groups,
  statement,
  lang,
}: {
  groups: Group[];
  statement: boolean;
  lang: Lang;
}) {
  const rows = groups.filter((g) => g.statement === statement);
  if (!rows.length) return null;
  return (
    <nav
      className="schedule-browse schedule-exclusions"
      aria-label={statement ? scheduleCopy(lang).needsReview : scheduleCopy(lang).excluded}
    >
      {rows.map((g) => (
        <a key={g.key} id={'reason-' + g.key} href={target(g)}>
          {g.label} ({g.sources.length})
        </a>
      ))}
    </nav>
  );
}

export function ExclusionList({
  id,
  report,
  group,
  selection,
  hasDigest,
  lang,
}: {
  id: string;
  report: Calculation;
  group: Group;
  selection: Selection;
  hasDigest: boolean;
  lang: Lang;
}) {
  const copy = scheduleCopy(lang);
  const start = pageStart(selection.offset);
  if (selection.sale !== undefined || start === null || start >= group.sources.length)
    return (
      <p className="schedule-browse" id="schedule-items" role="alert">
        {copy.invalid}
      </p>
    );
  const visible = group.sources.slice(start, start + pageSize);
  const indices = new Map<string, number>();
  if (!group.statement) report.disposals.forEach((row, i) => indices.set(row.id, i));
  return (
    <section id="schedule-items" className="schedule-browse" tabIndex={-1}>
      <h2>
        {group.statement ? copy.excludedLines : copy.excludedSales} · {group.label}
      </h2>
      <p>
        {copy.rows} {start + 1}–{start + visible.length} / {group.sources.length}
      </p>
      <ol start={start + 1}>
        {visible.map((source) => (
          <li key={source}>
            {group.statement ? copy.lineNumber : copy.disposal} <bdi>{source}</bdi>
            {typeof source === 'number' && hasDigest && (
              <StatementLink line={source} group={group.key} start={start} lang={lang} />
            )}
            {typeof source === 'string' && (
              <SaleLink id={id} index={indices.get(source)!} label={copy.traceSale} excluded />
            )}
          </li>
        ))}
      </ol>
      <nav aria-label={group.label}>
        {start > 0 && <a href={target(group, start - pageSize)}>{copy.previous}</a>}
        {start + pageSize < group.sources.length && (
          <a href={target(group, start + pageSize)}>{copy.next}</a>
        )}
        <a href={'#reason-' + group.key}>{copy.backReason}</a>
      </nav>
    </section>
  );
}
