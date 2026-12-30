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
  | 'holdings'
  | 'transferMatches'
  | 'rulePack'
  | 'timeZone'
  | 'taxYear'
  | 'reportingCurrency'
>;

export function lineAnchor(
  type: 'disposal' | 'income' | 'expense' | 'open-lot' | 'transfer',
  id: string,
) {
  return type + '-' + Buffer.from(id).toString('base64url');
}

export const lineCopy = {
  en: {
    title: 'Report lines for this transaction',
    balances: 'Linked lots still open at year end',
    source: 'Acquired or moved',
    reduced: 'Reduced by this transaction',
    both: 'Acquired or moved and reduced',
    balanceNote:
      'These amounts are the remaining units and basis for each lot at year end. They are not amounts sold or taxable gains.',
    back: 'Back to this transaction’s report lines',
    direct: 'Disposal',
    basis: 'Lot used in a disposal',
    income: 'Income',
    expense: 'Expense',
    expenses: 'Separate expense entries',
    paidAt: 'Paid',
    rules: 'Rules',
    expenseNote: 'These entries exclude cost basis and selling costs already shown with disposals.',
    note: 'Only recorded links appear here. An individual acquisition may not be identifiable under average cost. The full report and downloads are unchanged.',
    inspectPair: 'View this matched transfer',
    pair: 'Includes the matched transfer for these two transactions',
    none: 'No linked disposal, income or expense lines in this report.',
  },
  ja: {
    title: 'この取引に関連する申告用の明細',
    balances: '年末に残った関連ロット',
    source: '取得・移動',
    reduced: 'この取引で一部減少',
    both: '取得・移動と一部減少',
    balanceNote:
      '各ロットの年末時点の残数量と取得費を表示します。売却数量や課税対象の利益ではありません。',
    back: 'この取引のレポート明細に戻る',
    direct: '譲渡',
    basis: '譲渡に使用したロット',
    income: '所得',
    expense: '経費',
    expenses: '個別の経費明細',
    paidAt: '支払日',
    rules: '適用ルール',
    expenseNote: '譲渡明細に記載された取得費と売却費用は含みません。',
    note: '記録から関連を確認できる明細だけを表示します。平均法では個々の取得を特定できない場合があります。レポート全体とダウンロード内容は変わりません。',
    inspectPair: 'この振替の詳細を見る',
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
  const reachable = new Set<Lot>();
  for (const lot of queue) {
    reachable.add(lot);
    if (
      (lot.eventId !== null && events.has(lot.eventId)) ||
      (lot.parentLotId !== null && related.get(lot.parentLotId) === lot.asset)
    )
      related.set(lot.id, lot.asset);
    for (const child of children.get(lot.id) ?? [])
      if (child.asset === lot.asset) queue.push(child);
  }
  return { related, reachable };
}

export type BalanceRole = 'source' | 'reduced' | 'both';

export function transactionTrace(
  calc: Pick<Records, 'lots' | 'transferMatches' | 'holdings'>,
  eventId: string,
) {
  const pairs = calc.transferMatches.filter(
    (m) => m.withdrawalId === eventId || m.depositId === eventId,
  );
  const candidate = pairs.length === 1 ? pairs[0] : undefined;
  const pair =
    candidate &&
    candidate.withdrawalId !== candidate.depositId &&
    !calc.transferMatches.some(
      (m) =>
        m !== candidate &&
        (m.transferId === candidate.transferId ||
          m.withdrawalId === candidate.withdrawalId ||
          m.withdrawalId === candidate.depositId ||
          m.depositId === candidate.withdrawalId ||
          m.depositId === candidate.depositId),
    )
      ? candidate
      : undefined;
  const events = new Set([eventId]);
  if (pair) events.add(pair.transferId);
  const { related, reachable } = relatedLots(calc.lots, events);
  // A link needs exactly one target in Holdings. Pooled balances have no
  // individual wallet and must never be attributed to an acquisition.
  const wallets = new Map<string, number>();
  for (const h of calc.holdings) {
    if (h.accountId == null) continue;
    const key = JSON.stringify([h.asset, h.accountId]);
    wallets.set(key, (wallets.get(key) ?? 0) + 1);
  }
  const balances = new Map<Lot, BalanceRole>();
  for (const lot of calc.lots) {
    if (
      !lot.yearEnd ||
      !reachable.has(lot) ||
      wallets.get(JSON.stringify([lot.asset, lot.accountId])) !== 1
    )
      continue;
    const source = related.has(lot.id);
    const reduced = lot.yearEnd.reductions?.some(
      (use) => use.eventId !== null && events.has(use.eventId),
    );
    if (source || reduced) balances.set(lot, source ? (reduced ? 'both' : 'source') : 'reduced');
  }
  return { eventId, events, related, pair, balances };
}

export function TransactionLines({
  calc,
  eventId,
  lang,
  transferHref,
  trace = transactionTrace(calc, eventId),
}: {
  calc: Records;
  eventId: string;
  lang: Lang;
  transferHref?: string | undefined;
  trace?: ReturnType<typeof transactionTrace> | undefined;
}) {
  const labels = lineCopy[lang];
  const tr = t(lang).report;
  const { events, pair, related, balances } = trace;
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
        {labels.title} · {calc.taxYear} ({lines.length + balances.size})
      </h2>
      <SourceLinks id={eventId} />
      {pair && (
        <p>
          {labels.pair} · <SourceLinks id={pair.transferId} match={pair} />
          {transferHref && (
            <>
              <br />
              <a href={transferHref}>{labels.inspectPair}</a>
            </>
          )}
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
      ) : !balances.size ? (
        <p className="empty">{labels.none}</p>
      ) : null}
      {balances.size > 0 && (
        <>
          <h3>
            {labels.balances} ({balances.size})
          </h3>
          <p className="small muted">{labels.balanceNote}</p>
          <ol>
            {Array.from(balances, ([lot, role]) => (
              <li key={lot.id}>
                <a href={'#' + lineAnchor('open-lot', lot.id)}>
                  {labels[role]} · {lot.accountId} · {tr.acquiredAt}{' '}
                  {date(lot.acquiredAt, lang, calc.timeZone)} · {qty(lot.yearEnd!.quantity)}{' '}
                  {asset(lot.asset)} · {tr.yearEndCostBasis} {qty(lot.yearEnd!.costBasis)}{' '}
                  {calc.reportingCurrency}
                </a>
              </li>
            ))}
          </ol>
        </>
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
