import { describeValuation } from '../../lib/describe-valuation';
import { indexLots } from '@svdt/tax-engine';
import type { Calculation, Lot } from '../../lib/api-types';
import { date, asset, money, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { SourceLinks } from '../source-links';
import { RuleCitations } from './rule-citations';

type Records = Pick<
  Calculation,
  | 'disposals'
  | 'income'
  | 'expenses'
  | 'lots'
  | 'transferMatches'
  | 'rulePack'
  | 'timeZone'
  | 'taxYear'
  | 'reportingCurrency'
>;

export function lineAnchor(type: 'disposal' | 'income' | 'expense', id: string) {
  return type + '-' + Buffer.from(id).toString('base64url');
}

export const lineCopy = {
  en: {
    title: 'Report lines for this transaction',
    direct: 'Disposal',
    basis: 'Lot used in a disposal',
    income: 'Income',
    expense: 'Expense',
    expenses: 'Separate expense entries',
    paidAt: 'Paid',
    rules: 'Rules',
    expenseNote: 'These entries exclude cost basis and selling costs already shown with disposals.',
    note: 'Only recorded links appear here. An individual acquisition may not be identifiable under average cost. The full report and downloads are unchanged.',
    pair: 'Includes the matched transfer for these two transactions',
    none: 'No linked disposal, income or expense lines in this report.',
  },
  ja: {
    title: 'この取引に関連する申告用の明細',
    direct: '譲渡',
    basis: '譲渡に使用したロット',
    income: '所得',
    expense: '経費',
    expenses: '個別の経費明細',
    paidAt: '支払日',
    rules: '適用ルール',
    expenseNote: '譲渡明細に記載された取得費と売却費用は含みません。',
    note: '記録から関連を確認できる明細だけを表示します。平均法では個々の取得を特定できない場合があります。レポート全体とダウンロード内容は変わりません。',
    pair: '次の2件に対応する振替も対象です',
    none: 'この年のレポートに関連する譲渡・所得・経費の明細はありません。',
  },
};

// Traverse from unambiguous roots. Cycles, duplicate IDs and missing parents
// cannot establish an acquisition. Visit each reachable lot at most once.
function relatedLots(lots: Lot[], events: Set<string>) {
  const unique = indexLots(lots);
  const children = new Map<string, Lot[]>();
  const queue: Lot[] = [];
  for (const lot of unique.values()) {
    if (!lot) continue;
    if (lot.parentLotId === null) queue.push(lot);
    else {
      const group = children.get(lot.parentLotId);
      if (group) group.push(lot);
      else children.set(lot.parentLotId, [lot]);
    }
  }
  const related = new Map<string, string>();
  for (const lot of queue) {
    if (
      (lot.eventId !== null && events.has(lot.eventId)) ||
      (lot.parentLotId !== null && related.get(lot.parentLotId) === lot.asset)
    )
      related.set(lot.id, lot.asset);
    for (const child of children.get(lot.id) ?? [])
      if (child.asset === lot.asset) queue.push(child);
  }
  return related;
}

export function TransactionLines({
  calc,
  eventId,
  lang,
}: {
  calc: Records;
  eventId: string;
  lang: Lang;
}) {
  const labels = lineCopy[lang];
  const tr = t(lang).report;
  const pairs = calc.transferMatches.filter(
    (m) => m.withdrawalId === eventId || m.depositId === eventId,
  );
  const pair = pairs.length === 1 ? pairs[0] : undefined;
  const events = new Set([eventId]);
  if (pair) events.add(pair.transferId);
  const related = relatedLots(calc.lots, events);
  const lines: {
    anchor: string;
    role: string;
    at: string;
    quantity: string;
    asset: string;
    amount: string;
    metric: string;
  }[] = [];
  for (const d of calc.disposals) {
    const direct = events.has(d.eventId);
    if (!direct && (d.lotId === null || related.get(d.lotId) !== d.asset)) continue;
    lines.push({
      anchor: lineAnchor('disposal', d.id),
      role: direct ? labels.direct : labels.basis,
      at: d.disposedAt,
      quantity: d.quantity,
      asset: d.asset,
      amount: d.gain,
      metric: tr.gain,
    });
  }
  calc.income.forEach((i) => {
    if (events.has(i.eventId))
      lines.push({
        anchor: lineAnchor('income', i.id),
        role: labels.income,
        at: i.receivedAt,
        quantity: i.quantity,
        asset: i.asset,
        amount: i.value,
        metric: tr.value,
      });
  });
  calc.expenses.forEach((e) => {
    if (events.has(e.eventId))
      lines.push({
        anchor: lineAnchor('expense', e.id),
        role: labels.expense,
        at: e.paidAt,
        quantity: e.quantity,
        asset: e.asset,
        amount: e.value,
        metric: tr.value,
      });
  });
  return (
    <section id="transaction-lines" tabIndex={-1} className="card transaction-lines">
      <h2>
        {labels.title} · {calc.taxYear} ({lines.length})
      </h2>
      <SourceLinks id={eventId} />
      {pair && (
        <p>
          {labels.pair} · <SourceLinks id={pair.transferId} match={pair} />
        </p>
      )}
      {lines.length ? (
        <ol>
          {lines.map((line) => (
            <li key={line.anchor}>
              <a href={'#' + line.anchor}>
                {line.role} · {date(line.at, lang, calc.timeZone)} · {qty(line.quantity)}{' '}
                {asset(line.asset)} · {line.metric} {money(line.amount, calc.reportingCurrency)}
              </a>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">{labels.none}</p>
      )}
      <p className="small muted">{labels.note}</p>
    </section>
  );
}

export function Expenses({ calc, lang }: { calc: Records; lang: Lang }) {
  if (!calc.expenses.length) return null;
  const labels = lineCopy[lang];
  const tr = t(lang);
  const pairs = new Map(calc.transferMatches.map((m) => [m.transferId, m]));
  return (
    <section className="card" id="expense-entries">
      <h2>{labels.expenses}</h2>
      <p className="small muted">{labels.expenseNote}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{tr.report.asset}</th>
              <th>{tr.report.account}</th>
              <th>{labels.paidAt}</th>
              <th className="num">{tr.report.value}</th>
              <th>{tr.tx.source}</th>
            </tr>
          </thead>
          <tbody>
            {calc.expenses.map((e) => (
              <tr key={e.id} id={lineAnchor('expense', e.id)} tabIndex={-1}>
                <td>
                  {qty(e.quantity)} {asset(e.asset)}
                </td>
                <td>{e.accountId}</td>
                <td>{date(e.paidAt, lang, calc.timeZone)}</td>
                <td className="num">
                  {money(e.value, calc.reportingCurrency)}
                  {e.valueSource && (
                    <details className="explain">
                      <summary>{tr.report.priceSource}</summary>
                      {describeValuation(e.valueSource, lang, calc.reportingCurrency)}
                    </details>
                  )}
                </td>
                <td>
                  <SourceLinks id={e.eventId} match={pairs.get(e.eventId)} />
                  {e.ruleRefs.length > 0 && (
                    <details className="explain">
                      <summary>{labels.rules}</summary>
                      <ul>
                        <RuleCitations pack={calc.rulePack} ids={e.ruleRefs} />
                      </ul>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
