import { dec, type Decimal } from './decimal';
import { localDate, parseInstant } from './time';
import type {
  ExternalDepositEvent,
  ExternalWithdrawalEvent,
  LedgerEvent,
  TransferEvent,
} from './ledger';

export interface TransferMatch {
  withdrawalId: string;
  depositId: string;
  transferId: string;
  evidence: {
    asset: string;
    fromAccountId: string;
    toAccountId: string;
    withdrawnAt: string;
    depositedAt: string;
    sentQuantity: string;
    receivedQuantity: string;
    feeQuantity: string;
  };
}

// Keep source IDs for ledger navigation. Detailed evidence belongs to the report years
// touched by the pair, including when the two source timestamps straddle local New Year.
export function reportTransferMatches(
  matches: readonly TransferMatch[],
  report: { taxYear: number; timeZone: string },
) {
  const inYear = (at: string) => localDate(at, report.timeZone).year === report.taxYear;
  return matches.map((match) => {
    const { withdrawnAt, depositedAt } = match.evidence;
    return inYear(withdrawnAt) || inYear(depositedAt) ? match : { ...match, evidence: null };
  });
}

export interface MatchOptions {
  /** How long after the withdrawal the deposit may arrive. Default 72 h. */
  windowHours?: number;
  /**
   * How far the deposit's timestamp may precede the withdrawal's. Exchanges stamp at
   * different moments (sender at completion, receiver at detection). Default 30 min.
   */
  clockSkewMinutes?: number;
  /** Largest share of the withdrawal that may be lost to network fees. Default 2%. */
  maxFeeRatio?: string;
}

interface Timed<E> {
  e: E;
  ms: number;
}

export type UnmatchedReason =
  | 'no_counterpart'
  | 'protected_only'
  | 'outside_window'
  | 'received_more'
  | 'received_less'
  | 'quantity_range'
  | 'paired_elsewhere';

type Alternatives = Map<string, { first: string; count: number }>;
function recordAlternative(index: Alternatives, id: string, otherId: string) {
  const existing = index.get(id);
  if (existing) existing.count++;
  else index.set(id, { first: otherId, count: 1 });
}

type WindowCheck = 'received_more' | 'received_less' | 'quantity_range' | 'paired_elsewhere';

// A valid alternative outranks any quantity mismatch. Mixed mismatches must not
// suggest changing a quantity in one direction when examples exist on both sides.
function recordCheck(checks: Map<string, WindowCheck>, id: string, check: WindowCheck) {
  const previous = checks.get(id);
  if (!previous || check === 'paired_elsewhere') checks.set(id, check);
  else if (previous !== 'paired_elsewhere' && previous !== check) checks.set(id, 'quantity_range');
}

/** Explain only the remaining external movements. The normal ledger path skips diagnostics. */
export function explainTransferMatches(events: readonly LedgerEvent[], options: MatchOptions = {}) {
  const checks = new Map<string, WindowCheck>();
  const alternatives: Alternatives = new Map();
  const result = pairTransfers(events, options, { checks, alternatives });
  const sent = new Map<string, Set<string>>();
  const received = new Map<string, Set<string>>();
  const protectedDeposits = new Map<string, Set<string>>();
  for (const e of events) {
    if (e.kind !== 'external_deposit' && e.kind !== 'external_withdrawal') continue;
    const asset = e.kind === 'external_deposit' ? e.received.asset : e.sent.asset;
    const index =
      e.kind === 'external_withdrawal'
        ? sent
        : e.costBasis || e.acquiredAt
          ? protectedDeposits
          : received;
    const accounts = index.get(asset) ?? new Set<string>();
    accounts.add(e.accountId);
    index.set(asset, accounts);
  }
  const other = (accounts: Set<string> | undefined, account: string) =>
    accounts && (accounts.size > 1 || !accounts.has(account));
  const reasons = new Map<string, UnmatchedReason>();
  for (const e of result.events) {
    if (e.kind === 'external_withdrawal') {
      const asset = e.sent.asset;
      reasons.set(
        e.id,
        checks.get(e.id) ??
          (other(received.get(asset), e.accountId)
            ? 'outside_window'
            : other(protectedDeposits.get(asset), e.accountId)
              ? 'protected_only'
              : 'no_counterpart'),
      );
    } else if (e.kind === 'external_deposit' && !e.costBasis && !e.acquiredAt) {
      reasons.set(
        e.id,
        checks.get(e.id) ??
          (other(sent.get(e.received.asset), e.accountId) ? 'outside_window' : 'no_counterpart'),
      );
    }
  }
  // An unmatched leg can have many eligible counterparts. Keep one pointer
  // per leg rather than retaining a potentially quadratic set of pairs.
  const usedBy = new Map<string, TransferMatch>();
  for (const match of result.matches) {
    usedBy.set(match.withdrawalId, match);
    usedBy.set(match.depositId, match);
  }
  const competition = new Map<
    string,
    { eligible: number; withdrawalId: string; depositId: string }
  >();
  for (const [id, reason] of reasons) {
    if (reason !== 'paired_elsewhere') continue;
    const { first, count } = alternatives.get(id)!;
    const { withdrawalId, depositId } = usedBy.get(first)!;
    competition.set(id, { eligible: count, withdrawalId, depositId });
  }
  return { ...result, reasons, competition };
}

/**
 * Pairs a withdrawal from one of the user's accounts with a deposit into another, and
 * replaces the pair with a single `transfer` (not taxable; basis moves with the coins).
 * The shortfall between sent and received becomes the transfer's network fee.
 *
 * Deterministic and greedy: withdrawals in time order each take the closest eligible
 * deposit (by absolute time gap, then smallest shortfall, then id). Deposits with a
 * user-stated cost basis or acquisition date are left alone.
 *
 * Timestamps are parsed once, and deposits are indexed per asset and sorted by time, so
 * each withdrawal only scans deposits inside its window.
 */
export function matchTransfers(
  events: readonly LedgerEvent[],
  options: MatchOptions & { protectedLegs?: ReadonlySet<string> } = {},
): { events: LedgerEvent[]; matches: TransferMatch[] } {
  return pairTransfers(events, options, undefined, options.protectedLegs);
}

function pairTransfers(
  events: readonly LedgerEvent[],
  options: MatchOptions,
  diagnostics?: { checks: Map<string, WindowCheck>; alternatives: Alternatives },
  protectedLegs?: ReadonlySet<string>,
) {
  const windowMs = (options.windowHours ?? 72) * 3_600_000;
  const skewMs = (options.clockSkewMinutes ?? 30) * 60_000;
  const maxFeeRatio = dec(options.maxFeeRatio ?? '0.02');
  const byTime = <E extends LedgerEvent>(a: Timed<E>, b: Timed<E>): number =>
    a.ms - b.ms || (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0);

  const withdrawals: Timed<ExternalWithdrawalEvent>[] = [];
  const depositsByAsset = new Map<string, Timed<ExternalDepositEvent>[]>();
  for (const e of events) {
    if (protectedLegs?.has(e.id)) continue;
    if (e.kind === 'external_withdrawal') {
      withdrawals.push({ e, ms: parseInstant(e.timestamp) });
    } else if (e.kind === 'external_deposit' && !e.costBasis && !e.acquiredAt) {
      const list = depositsByAsset.get(e.received.asset) ?? [];
      list.push({ e, ms: parseInstant(e.timestamp) });
      depositsByAsset.set(e.received.asset, list);
    }
  }
  withdrawals.sort(byTime);
  for (const list of depositsByAsset.values()) list.sort(byTime);

  const used = new Set<string>();
  const replaced = new Map<string, TransferEvent | null>();
  const matches: TransferMatch[] = [];

  for (const { e: w, ms: wMs } of withdrawals) {
    const deposits = depositsByAsset.get(w.sent.asset);
    if (!deposits) continue;
    const wQty = dec(w.sent.quantity);
    const maxFee = wQty.times(maxFeeRatio);
    let best: { d: ExternalDepositEvent; gap: number; diff: Decimal } | null = null;
    for (let i = firstAtOrAfter(deposits, wMs - skewMs); i < deposits.length; i++) {
      const { e: d, ms: dMs } = deposits[i]!;
      if (dMs > wMs + windowMs) break;
      const taken = used.has(d.id);
      if (d.accountId === w.accountId || (taken && !diagnostics)) continue;
      const diff = wQty.minus(d.received.quantity);
      const tooMuch = diff.lessThan(0);
      const tooLittle = diff.greaterThan(maxFee);
      if (diagnostics) {
        const { checks, alternatives } = diagnostics;
        // Even a deposit consumed earlier can explain a later unmatched withdrawal.
        const check = tooMuch ? 'received_more' : tooLittle ? 'received_less' : 'paired_elsewhere';
        recordCheck(checks, w.id, check);
        recordCheck(checks, d.id, check);
        if (check === 'paired_elsewhere') {
          // Both lists are ordered by time and then ID, independent of file order.
          recordAlternative(alternatives, w.id, d.id);
          recordAlternative(alternatives, d.id, w.id);
        }
      }
      if (taken || tooMuch || tooLittle) continue;
      const gap = Math.abs(dMs - wMs);
      if (
        !best ||
        gap < best.gap ||
        (gap === best.gap && diff.lessThan(best.diff)) ||
        (gap === best.gap && diff.equals(best.diff) && d.id < best.d.id)
      ) {
        best = { d, gap, diff };
      }
    }
    if (!best) continue;
    used.add(best.d.id);
    const fee = best.diff;
    const transfer: TransferEvent = {
      kind: 'transfer',
      id: `transfer:${w.id}>${best.d.id}`,
      timestamp: w.timestamp,
      fromAccountId: w.accountId,
      toAccountId: best.d.accountId,
      asset: w.sent.asset,
      quantity: best.d.received.quantity,
      ...(fee.isZero()
        ? {}
        : {
            fee: {
              asset: w.sent.asset,
              quantity: fee.toFixed(),
              ...(w.sent.value
                ? {
                    value: {
                      amount: dec(w.sent.value.amount).times(fee).dividedBy(wQty).toFixed(),
                      currency: w.sent.value.currency,
                    },
                  }
                : {}),
            },
          }),
      sourceRef: `matched ${w.id} + ${best.d.id}`,
    };
    replaced.set(w.id, transfer);
    replaced.set(best.d.id, null);
    matches.push({
      withdrawalId: w.id,
      depositId: best.d.id,
      transferId: transfer.id,
      evidence: {
        asset: transfer.asset,
        fromAccountId: w.accountId,
        toAccountId: best.d.accountId,
        withdrawnAt: w.timestamp,
        depositedAt: best.d.timestamp,
        sentQuantity: w.sent.quantity,
        receivedQuantity: best.d.received.quantity,
        feeQuantity: fee.toFixed(),
      },
    });
  }

  const out: LedgerEvent[] = [];
  for (const e of events) {
    if (!replaced.has(e.id)) out.push(e);
    else {
      const t = replaced.get(e.id);
      if (t) out.push(t);
    }
  }
  return { events: out, matches };
}

/** Index of the first deposit with `ms >= target` (list sorted by ms). */
function firstAtOrAfter(list: readonly Timed<ExternalDepositEvent>[], target: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (list[mid]!.ms < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Check the selected pair, including any competing deposits and withdrawals. */
export function isCurrentTransfer(events: readonly LedgerEvent[], transferId: string): boolean {
  return matchTransfers(events).matches.some((match) => match.transferId === transferId);
}
