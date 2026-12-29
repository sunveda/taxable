import {
  dec,
  ZERO,
  fiatAsset,
  isFiat,
  parseInstant,
  type AssetAmount,
  type AssetId,
  type CurrencyCode,
  type Decimal,
  type EventId,
  type LedgerEvent,
} from '@svdt/domain';
import type { Override, OverrideOutcome } from './types';

/** How the user says an external withdrawal should be treated. */
export interface WithdrawalTreatment {
  as: 'own_wallet' | 'spent';
  /** Stated proceeds in the report currency; otherwise valued at market. */
  proceeds: Decimal | null;
  overrideId: string;
}

export interface ResolvedOverrides {
  /** Input events with price and basis overrides written into them. Same ids, same order. */
  events: LedgerEvent[];
  withdrawals: Map<EventId, WithdrawalTreatment>;
  /** Retain these source events for audit, but do not value them or create lots. */
  spam: Set<EventId>;
  returns: ReadonlyMap<EventId, Decimal>;
  priceOverrides: Map<AssetAmount, { overrideId: string; unitPrice: string }>;
  /** One per input override, oldest first. */
  outcomes: OverrideOutcome[];
}

/**
 * Applies the override layer (ADR-0009) to the normalized events.
 *
 * Overrides are append-only. For each target (event + what it changes) the latest active
 * override wins (by `createdAt`, then input order); earlier ones are `superseded`, and a `revoke` deactivates the override it
 * names. Overrides that can't apply never take a slot, so a mistyped correction can't
 * displace a valid earlier one. Pure: the same events and overrides give the same result.
 */
export function resolveOverrides(
  events: readonly LedgerEvent[],
  overrides: readonly Override[],
  reportingCurrency: CurrencyCode,
  matchedSources: readonly LedgerEvent[] = [],
): ResolvedOverrides {
  const byId = new Map<EventId, LedgerEvent>(events.map((e) => [e.id, e]));
  const matched = new Map(matchedSources.map((e) => [e.id, e]));
  // Stable sort: overrides with the same timestamp keep their input order, which callers
  // set to insertion order (timestamps can tie; ids carry no order).
  const ordered = [...overrides].sort(
    (a, b) => parseInstant(a.createdAt) - parseInstant(b.createdAt),
  );
  const status = new Map<string, OverrideOutcome>();
  const set = (o: Override, s: OverrideOutcome['status'], reason?: string): void => {
    status.set(o.id, {
      overrideId: o.id,
      eventId: o.eventId,
      status: s,
      ...(reason ? { reason } : {}),
    });
  };

  // Validate, and collect revocations.
  const valid: Override[] = [];
  const revoked = new Set<string>();
  const known = new Map(ordered.map((o) => [o.id, o]));
  for (const o of ordered) {
    const event = byId.get(o.eventId) ?? matched.get(o.eventId);
    if (!event) {
      set(o, 'event_not_found');
      continue;
    }
    const problem = checkOverride(o, event, known, reportingCurrency);
    if (problem) {
      set(o, 'not_applicable', problem);
      continue;
    }
    if (o.action.type === 'revoke') {
      revoked.add(o.action.overrideId);
      set(o, 'applied');
    } else {
      valid.push(o);
    }
  }

  // A changed receipt can make a spam decision dormant. Revoking it must
  // still clear the warning and prevent reactivation if the source returns.
  for (const id of revoked) {
    const target = known.get(id);
    if (target?.action.type === 'mark_spam') set(target, 'revoked');
  }

  // Latest active override per slot wins.
  const winners = new Map<string, Override>();
  for (const o of valid) {
    if (revoked.has(o.id)) {
      set(o, 'revoked');
      continue;
    }
    // A correction entered in another currency must never occupy this report's
    // slot. Resolve revocations first so a withdrawn correction stays withdrawn.
    const action = o.action;
    if (
      action.type !== 'revoke' &&
      action.type !== 'mark_spam' &&
      (action.type !== 'classify_withdrawal' || action.proceeds !== undefined) &&
      action.currency !== undefined &&
      action.currency !== reportingCurrency
    ) {
      set(o, 'not_applicable', 'currency_mismatch');
      continue;
    }
    const slot = slotOf(o);
    const prev = winners.get(slot);
    if (prev) set(prev, 'superseded');
    winners.set(slot, o);
    set(o, 'applied');
  }

  const priceOverrides: ResolvedOverrides['priceOverrides'] = new Map();
  const spam = new Set<EventId>();
  // A valid manual price or basis in either reporting currency protects the source.
  const valued = new Set(
    valid
      .filter(
        (o) =>
          !revoked.has(o.id) &&
          (o.action.type === 'set_cost_basis' || o.action.type === 'set_unit_price'),
      )
      .map((o) => o.eventId),
  );
  const patched = new Map<EventId, LedgerEvent>();
  const withdrawals = new Map<EventId, WithdrawalTreatment>();
  for (const o of winners.values()) {
    if (o.action.type === 'mark_spam') {
      if (matched.has(o.eventId)) set(o, 'not_applicable', 'spam_transfer');
      else if (valued.has(o.eventId)) set(o, 'not_applicable', 'spam_value');
      else spam.add(o.eventId);
      continue;
    }
    // A matched leg remains a valid target for history and own-wallet confirmation.
    // Its price is not a price for the derived transfer fee. Keep the existing
    // matched_transfer_source explanation for that unapplied correction.
    if (matched.has(o.eventId)) {
      if (o.action.type !== 'classify_withdrawal' || o.action.as !== 'own_wallet')
        set(o, 'event_not_found');
      continue;
    }
    const event = patched.get(o.eventId) ?? byId.get(o.eventId)!;
    const action = o.action;
    switch (action.type) {
      case 'set_unit_price': {
        const price = dec(action.unitPrice);
        const priced = (a: AssetAmount): AssetAmount => {
          if (a.asset !== action.asset) return a;
          const corrected = {
            ...a,
            value: { amount: dec(a.quantity).times(price).toFixed(), currency: reportingCurrency },
          };
          priceOverrides.set(corrected, { overrideId: o.id, unitPrice: price.toFixed() });
          return corrected;
        };
        patched.set(o.eventId, mapAmounts(event, priced));
        break;
      }
      case 'set_cost_basis': {
        if (event.kind !== 'external_deposit') break; // checked above
        patched.set(o.eventId, {
          ...event,
          costBasis: { amount: dec(action.costBasis).toFixed(), currency: reportingCurrency },
          ...(action.acquiredAt ? { acquiredAt: action.acquiredAt } : {}),
        });
        break;
      }
      case 'classify_withdrawal':
        withdrawals.set(o.eventId, {
          as: action.as,
          overrideId: o.id,
          proceeds: action.as === 'spent' && action.proceeds ? dec(action.proceeds) : null,
        });
        break;
      case 'revoke':
        break;
    }
  }

  const corrected = events.map((e) => patched.get(e.id) ?? e);
  const returns = returningQuantities(corrected, withdrawals);
  if (spam.size) {
    for (const o of winners.values()) {
      if (o.action.type === 'mark_spam' && spam.has(o.eventId) && returns.has(o.eventId)) {
        spam.delete(o.eventId);
        set(o, 'not_applicable', 'spam_return');
      }
    }
  }
  return {
    events: corrected,
    withdrawals,
    priceOverrides,
    spam,
    returns,
    outcomes: ordered.map((o) => status.get(o.id)!),
  };
}

function slotOf(o: Override): string {
  const a = o.action;
  switch (a.type) {
    case 'set_unit_price':
      return `${o.eventId}\u0000price\u0000${a.asset}`;
    case 'mark_spam':
      return `${o.eventId}\u0000spam`;
    case 'set_cost_basis':
      return `${o.eventId}\u0000basis`;
    case 'classify_withdrawal':
      return `${o.eventId}\u0000withdrawal`;
    case 'revoke':
      return `${o.eventId}\u0000revoke\u0000${o.id}`;
  }
}

export function spamSourceProblem(
  event: LedgerEvent,
  a: Extract<Override['action'], { type: 'mark_spam' }>,
): string | null {
  if (event.kind !== 'external_deposit' || isFiat(event.received.asset))
    return 'event_kind_mismatch';
  if (
    event.accountId !== a.accountId ||
    event.timestamp !== a.receivedAt ||
    event.received.asset !== a.asset ||
    event.received.quantity !== a.quantity
  )
    return 'spam_source_changed';
  if (event.costBasis || event.acquiredAt || event.received.value) return 'spam_value';
  return null;
}

/** Why an override can't apply to its event, or `null` if it can. */
function checkOverride(
  o: Override,
  event: LedgerEvent,
  all: ReadonlyMap<string, Override>,
  reportingCurrency: CurrencyCode,
): string | null {
  const a = o.action;
  switch (a.type) {
    case 'set_unit_price':
      if (a.asset === fiatAsset(a.currency ?? reportingCurrency))
        return 'report_currency_has_no_price';
      if (!amountsOf(event).some((x) => x.asset === a.asset)) return 'asset_not_in_event';
      return nonNegative(a.unitPrice) ? null : 'invalid_amount';
    case 'mark_spam':
      return spamSourceProblem(event, a);
    case 'set_cost_basis':
      if (event.kind !== 'external_deposit') return 'event_kind_mismatch';
      if (!nonNegative(a.costBasis)) return 'invalid_amount';
      if (a.acquiredAt !== undefined) {
        const at = instantOrNull(a.acquiredAt);
        if (at === null) return 'invalid_timestamp';
        if (at > parseInstant(event.timestamp)) return 'acquired_after_receipt';
      }
      return null;
    case 'classify_withdrawal':
      if (event.kind !== 'external_withdrawal') return 'event_kind_mismatch';
      if (a.proceeds !== undefined && (a.as !== 'spent' || !nonNegative(a.proceeds))) {
        return 'invalid_amount';
      }
      return null;
    case 'revoke': {
      const target = all.get(a.overrideId);
      if (!target || target.eventId !== o.eventId) return 'target_not_found';
      if (target.action.type === 'revoke') return 'cannot_revoke_revoke';
      return null;
    }
  }
}

function amountsOf(e: LedgerEvent): AssetAmount[] {
  switch (e.kind) {
    case 'trade':
      return [e.sent, e.received, ...(e.fee ? [e.fee] : [])];
    case 'transfer':
      return e.fee ? [e.fee] : [];
    case 'income':
    case 'external_deposit':
      return [e.received];
    case 'fee':
      return [e.fee];
    case 'external_withdrawal':
      return [e.sent];
  }
}

function mapAmounts(e: LedgerEvent, f: (a: AssetAmount) => AssetAmount): LedgerEvent {
  switch (e.kind) {
    case 'trade':
      return {
        ...e,
        sent: f(e.sent),
        received: f(e.received),
        ...(e.fee ? { fee: f(e.fee) } : {}),
      };
    case 'transfer':
      return e.fee ? { ...e, fee: f(e.fee) } : e;
    case 'income':
    case 'external_deposit':
      return { ...e, received: f(e.received) };
    case 'fee':
      return { ...e, fee: f(e.fee) };
    case 'external_withdrawal':
      return { ...e, sent: f(e.sent) };
  }
}

function nonNegative(s: string): boolean {
  try {
    const d = dec(s);
    return d.isFinite() && !d.isNegative();
  } catch {
    return false;
  }
}

function instantOrNull(ts: string): number | null {
  try {
    return parseInstant(ts);
  } catch {
    return null;
  }
}

/** Identify returns before valuing any potentially excluded deposits. Use the same
 * order as engine items: receipts before withdrawals at equal instants, then ID. */
function returningQuantities(
  events: readonly LedgerEvent[],
  withdrawals: ReadonlyMap<EventId, WithdrawalTreatment>,
) {
  const returned = new Map<EventId, Decimal>();
  const movements = events.flatMap((e) => {
    if (
      e.kind === 'external_withdrawal' &&
      !isFiat(e.sent.asset) &&
      withdrawals.get(e.id)?.as !== 'spent'
    )
      return [{ ms: parseInstant(e.timestamp), id: e.id, amount: e.sent, rank: 2 }];
    if (e.kind === 'external_deposit' && !e.costBasis && !e.acquiredAt && !isFiat(e.received.asset))
      return [{ ms: parseInstant(e.timestamp), id: e.id, amount: e.received, rank: 1 }];
    return [];
  });
  movements.sort(
    (a, b) => a.ms - b.ms || a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const parked = new Map<AssetId, Decimal>();
  for (const { id, amount, rank } of movements) {
    const available = parked.get(amount.asset) ?? ZERO;
    const quantity = dec(amount.quantity);
    if (rank === 2) parked.set(amount.asset, available.plus(quantity));
    else if (available.greaterThan(ZERO)) {
      const back = available.lessThan(quantity) ? available : quantity;
      parked.set(amount.asset, available.minus(back));
      returned.set(id, back);
    }
  }
  return returned;
}
