import {
  addYears,
  compareLocalDates,
  localDate,
  parseInstant,
  allocateProportionally,
  ZERO,
  type AccountId,
  type AssetId,
  type Decimal,
  type EventId,
  type Timestamp,
} from '@svdt/domain';
import {
  resolveTimeZone,
  UnsupportedTaxYearError,
  type CostBasisMethod,
  type RuleId,
  type YearRules,
} from '@svdt/rule-packs';
import {
  effectsOfEvent,
  effectsOfOpeningPosition,
  UNCONNECTED_WALLETS,
  type Effect,
  type EffectContext,
} from './effects';
import { IdentificationError, indexIdentifications } from './identification';
import { sortIssues } from './issues';
import { resolveOverrides } from './overrides';
import { createPool, LotPool, TotalAveragePool, type Pool } from './pools';
import { summarize } from './summary';
import type {
  CalculationInput,
  CalculationResult,
  ConsumedPart,
  Disposal,
  ExpenseRecord,
  Holding,
  IncomeRecord,
  Issue,
  Lot,
} from './types';
import { Valuer } from './valuation';

export const ENGINE_VERSION = '0.14.0';

// Colons delimit opening lot IDs. Escape percent first to keep literal escape sequences distinct.
const openingIdPart = (value: string) => value.replaceAll('%', '%25').replaceAll(':', '%3A');

/** One thing that happens at a point in time: a ledger event or a declared opening position. */
interface Item {
  ms: number;
  /**
   * Order within the same instant: opening positions (0), then events that acquire units
   * (1), then everything else (2). Exports often share a timestamp between a buy and a sell
   * and list rows newest-first, so file order and ids can't be trusted for ties.
   */
  rank: number;
  id: string;
  eventId: EventId | null;
  timestamp: Timestamp;
  year: number;
  effects: Effect[];
}

/**
 * Computes a tax year. Pure and deterministic (ADR-0006): no I/O, no clock, no randomness;
 * the same input always yields the same output.
 */
export function calculate(input: CalculationInput): CalculationResult {
  const pack = input.rulePack;
  const timeZone = resolveTimeZone(pack, input.timeZone);
  const targetRules = pack.yearRules(input.taxYear);
  const scope = targetRules.basisScope;
  const yearOf = (ts: Timestamp): number => localDate(ts, timeZone).year;

  const issues: Issue[] = [];
  const issueIds = new Set<string>();
  const addIssue = (issue: Omit<Issue, 'id'>, key: string): void => {
    let id = `${issue.kind}:${key}`;
    for (let n = 2; issueIds.has(id); n++) id = `${issue.kind}:${key}:${n}`;
    issueIds.add(id);
    issues.push({ id, ...issue });
  };

  // --- Override layer (ADR-0009) ----------------------------------------------------------
  const resolved = resolveOverrides(
    input.events,
    input.overrides ?? [],
    pack.reportingCurrency,
    input.matchedSources,
  );
  const choices = input.specificIdentifications ?? [];
  const pending = indexIdentifications(
    choices,
    resolved.events,
    targetRules.costBasis.specificIdentification === true && scope === 'per_account',
  );
  const valuer = new Valuer(pack.reportingCurrency, input.prices ?? [], resolved.priceOverrides);
  const eventsById = new Map(resolved.events.map((e) => [e.id, e]));
  for (const source of input.matchedSources ?? []) eventsById.set(source.id, source);
  for (const o of resolved.outcomes) {
    if (o.status === 'event_not_found') {
      addIssue(
        {
          kind: 'orphaned_override',
          eventIds: [o.eventId],
          asset: null,
          taxYear: input.taxYear,
          impact: { min: ZERO, max: ZERO },
          impactKnown: false,
          message: `Correction ${o.overrideId} points to event ${o.eventId}, which is no longer in the imported data (it may have been re-imported under a different id). It was not applied.`,
          params: { overrideId: o.overrideId, eventId: o.eventId },
        },
        o.overrideId,
      );
    } else if (o.status === 'not_applicable') {
      // A correction for a different report is valid in its own currency.
      // Its history explains the exclusion. Missing inputs still raise their own issues.
      if (o.reason === 'currency_mismatch') continue;
      const event = eventsById.get(o.eventId)!;
      const year = yearOf(event.timestamp);
      if (year > input.taxYear) continue;
      addIssue(
        {
          kind: 'invalid_override',
          eventIds: [o.eventId],
          asset: null,
          taxYear: year,
          impact: { min: ZERO, max: ZERO },
          impactKnown: true,
          message: `Correction ${o.overrideId} can't be applied to event ${o.eventId} (${o.reason ?? 'invalid'}); it was ignored.`,
          params: { overrideId: o.overrideId, eventId: o.eventId, reason: o.reason ?? '' },
        },
        o.overrideId,
      );
    }
  }

  // --- Cost-basis method per asset ------------------------------------------------------
  const methods: Record<AssetId, CostBasisMethod> = {};
  const methodFor = (asset: AssetId): CostBasisMethod => {
    const existing = methods[asset];
    if (existing) return existing;
    const requested =
      input.methods?.byAsset?.[asset] ?? input.methods?.default ?? targetRules.costBasis.default;
    let method = requested;
    const allowed = targetRules.costBasis.allowed.includes(requested);
    const needsPooling = requested === 'TOTAL_AVERAGE' && scope !== 'per_user';
    if (!allowed || needsPooling) {
      method = targetRules.costBasis.default;
      addIssue(
        {
          kind: 'method_not_allowed',
          eventIds: [],
          asset,
          taxYear: input.taxYear,
          impact: { min: ZERO, max: ZERO },
          impactKnown: true,
          message: `${requested} is not available for ${asset} under ${pack.name}; using ${method}.`,
          params: { requested, used: method },
        },
        asset,
      );
    }
    methods[asset] = method;
    return method;
  };

  // --- Collect and order everything up to the end of the tax year -----------------------
  const rulesCache = new Map<number, YearRules>();
  const rulesFor = (year: number): YearRules => {
    let r = rulesCache.get(year);
    if (!r) {
      r = historyRules(year);
      if (r.basisScope !== scope) {
        throw new Error(
          `${pack.id}: basis scope changes between ${year} and ${input.taxYear}; not supported yet`,
        );
      }
      rulesCache.set(year, r);
    }
    return r;
  };
  /**
   * Rules for a year of history. Years before the pack's first supported year (e.g. a 2013
   * purchase under a pack that starts in 2014) use the earliest supported rules, and the
   * fix queue says so, rather than failing the whole calculation.
   */
  function historyRules(year: number): YearRules {
    try {
      return pack.yearRules(year);
    } catch (err) {
      if (!(err instanceof UnsupportedTaxYearError) || year >= pack.supportedYears.from) throw err;
      const fallback = pack.supportedYears.from;
      addIssue(
        {
          kind: 'unsupported_history_year',
          eventIds: [],
          asset: null,
          taxYear: year,
          impact: { min: ZERO, max: ZERO },
          impactKnown: false,
          message: `${pack.name} rules for ${year} are not modelled; activity from ${year} was processed with the ${fallback} rules. Check the cost basis it carries forward.`,
          params: { year: String(year), appliedYear: String(fallback) },
        },
        String(year),
      );
      return pack.yearRules(fallback);
    }
  }
  const ctxFor = (year: number): EffectContext => ({
    rules: rulesFor(year),
    valuer,
    reportingCurrency: pack.reportingCurrency,
    withdrawals: resolved.withdrawals,
  });

  const items: Item[] = [];
  const firstEventMs = new Map<AssetId, number>();
  for (const e of resolved.events) {
    const year = yearOf(e.timestamp);
    if (year > input.taxYear) continue;
    const ms = parseInstant(e.timestamp);
    const effects = effectsOfEvent(ctxFor(year), e);
    items.push({
      ms,
      rank: effects.some((f) => f.type === 'acquire') ? 1 : 2,
      id: e.id,
      eventId: e.id,
      timestamp: e.timestamp,
      year,
      effects,
    });
  }
  for (const item of items) {
    for (const eff of item.effects) {
      if (eff.type === 'issue') continue;
      const prev = firstEventMs.get(eff.asset);
      if (prev === undefined || item.ms < prev) firstEventMs.set(eff.asset, item.ms);
    }
  }
  for (const p of input.openingPositions ?? []) {
    const year = yearOf(p.asOf);
    if (year > input.taxYear) continue;
    const ms = parseInstant(p.asOf);
    const method = methodFor(p.asset);
    const replaces =
      scope === 'per_account' && (method === 'FIFO' || method === 'LIFO' || method === 'HIFO');
    const id = `opening:${openingIdPart(p.accountId)}:${openingIdPart(p.asset)}:${p.asOf}`;
    const first = firstEventMs.get(p.asset);
    if (!replaces && first !== undefined && first < ms) {
      addIssue(
        {
          kind: 'opening_position_order',
          eventIds: [],
          asset: p.asset,
          taxYear: year,
          impact: { min: ZERO, max: ZERO },
          impactKnown: true,
          message: `Opening position for ${p.asset} is dated after earlier activity; with pooled basis it is added as an acquisition, not a replacement.`,
          params: { asOf: p.asOf },
        },
        id,
      );
    }
    const ruleRefs =
      p.reason === 'us_safe_harbor_2024_28' && pack.rules['us.safe_harbor']
        ? ['us.safe_harbor']
        : [];
    items.push({
      ms,
      rank: 0,
      id,
      eventId: null,
      timestamp: p.asOf,
      year,
      effects: effectsOfOpeningPosition(p, replaces, ruleRefs),
    });
  }
  items.sort((a, b) => a.ms - b.ms || a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  routeReturningDeposits(items);

  // --- State ------------------------------------------------------------------------------
  const pools = new Map<string, Pool>();
  const physical = new Map<string, Decimal>();
  const lots: Lot[] = [];
  const disposals: Disposal[] = [];
  const income: IncomeRecord[] = [];
  const expenses: ExpenseRecord[] = [];
  const holdingKey = (account: AccountId, asset: AssetId): string => `${account}\u0000${asset}`;
  const poolKey = (account: AccountId, asset: AssetId): string =>
    scope === 'per_account' ? holdingKey(account, asset) : `*\u0000${asset}`;
  const poolFor = (account: AccountId, asset: AssetId): Pool => {
    const key = poolKey(account, asset);
    let pool = pools.get(key);
    if (!pool) {
      pool = createPool(asset, methodFor(asset));
      pools.set(key, pool);
    }
    return pool;
  };
  const availableInAccount = (account: AccountId, asset: AssetId): Decimal => {
    const held = physical.get(holdingKey(account, asset)) ?? ZERO;
    return held.isPositive() ? held : ZERO;
  };
  const adjustPhysical = (account: AccountId, asset: AssetId, delta: Decimal): void => {
    const key = holdingKey(account, asset);
    physical.set(key, (physical.get(key) ?? ZERO).plus(delta));
  };

  const termOf = (
    rules: YearRules,
    acquiredAt: Timestamp | null,
    disposedAt: Timestamp,
  ): 'short' | 'long' | null => {
    if (!rules.holdingPeriod || !acquiredAt) return null;
    const acquired = localDate(acquiredAt, timeZone);
    const disposed = localDate(disposedAt, timeZone);
    return compareLocalDates(disposed, addYears(acquired, rules.holdingPeriod.longTermAfterYears)) >
      0
      ? 'long'
      : 'short';
  };

  const shortfallIssue = (
    item: Item,
    accountId: AccountId,
    asset: AssetId,
    shortfall: Decimal,
    impactMin: Decimal | null,
    what: string,
  ): void => {
    addIssue(
      {
        kind: 'negative_balance',
        eventIds: item.eventId ? [item.eventId] : [],
        asset,
        taxYear: item.year,
        impact: { min: impactMin ?? ZERO, max: ZERO },
        impactKnown: impactMin !== null,
        message: `${what} ${shortfall.toString()} ${asset} more than the history shows was held; that part is given a cost basis of 0. Import missing history or add an opening balance.`,
        params: {
          asset,
          shortfall: shortfall.toString(),
          // A shared basis pool can run short independently of the disposing wallet.
          ...(scope === 'per_account' && { accountId, reason: 'account_basis_shortfall' }),
        },
      },
      `${item.id}:${asset}`,
    );
  };

  const lotsById = new Map<string, Lot>();
  // A transfer must not turn a synthetic shortfall into identifiable inventory.
  const unidentifiable = new Set<string>();
  const newLot = (fields: Omit<Lot, 'id'>, id: string): Lot => {
    const lot: Lot = { id, ...fields };
    if (lot.quantity.isZero()) return lot;
    if (choices.length) {
      if (lotsById.has(id))
        throw new IdentificationError('Ambiguous lot IDs in the calculation history.');
      if (lot.origin === 'shortfall' || (lot.parentLotId && unidentifiable.has(lot.parentLotId)))
        unidentifiable.add(id);
    }
    lots.push(lot);
    lotsById.set(id, lot);
    return lot;
  };
  const lotRules = (lotId: string | null): RuleId[] =>
    lotId ? (lotsById.get(lotId)?.ruleRefs ?? []) : [];

  /**
   * Moves units between two of the user's accounts and returns the basis that moved. With
   * per-user pools the basis stays in the one pool, so only physical holdings change.
   */
  const moveUnits = (
    item: Item,
    eff: Extract<Effect, { type: 'move' }>,
    seq: number,
    what: string,
  ): Decimal => {
    const sameAccount = eff.fromAccountId === eff.toAccountId;
    if (sameAccount || scope === 'per_user') {
      // Pooled cost basis does not establish how many units the sending wallet held.
      const accountId = eff.fromAccountId;
      const available = availableInAccount(accountId, eff.asset);
      if (eff.quantity.greaterThan(available)) {
        const shortfall = eff.quantity.minus(available).toFixed();
        const reason = sameAccount ? 'same_account_transfer' : 'transfer_source_balance';
        addIssue(
          {
            kind: 'negative_balance',
            eventIds: item.eventId ? [item.eventId] : [],
            asset: eff.asset,
            taxYear: item.year,
            impact: { min: ZERO, max: ZERO },
            impactKnown: false,
            message: `The recorded transfer ${sameAccount ? 'within' : 'from'} ${accountId} exceeds its available balance by ${shortfall} ${eff.asset}. Check the account names and import any missing history.`,
            params: { asset: eff.asset, accountId, shortfall, reason },
          },
          `${item.id}:${eff.asset}`,
        );
      }
      if (sameAccount) return ZERO;
    }
    adjustPhysical(eff.fromAccountId, eff.asset, eff.quantity.negated());
    adjustPhysical(eff.toAccountId, eff.asset, eff.quantity);
    if (scope === 'per_user') {
      const pool = poolFor(eff.fromAccountId, eff.asset);
      const pooled = pool.quantity();
      if (pooled.isZero()) return ZERO;
      const moved = eff.quantity.lessThan(pooled) ? eff.quantity : pooled;
      return pool.costBasis().times(moved).dividedBy(pooled);
    }
    const baseId = item.eventId ?? item.id;
    const { parts, shortfall } = poolFor(eff.fromAccountId, eff.asset).take(eff.quantity, {
      eventId: item.eventId,
      timestamp: item.timestamp,
      kind: 'transfer',
    });
    const dest = poolFor(eff.toAccountId, eff.asset);
    parts.forEach((part, i) => {
      const lot = newLot(
        {
          accountId: eff.toAccountId,
          asset: eff.asset,
          quantity: part.quantity,
          costBasis: part.costBasis,
          acquiredAt: part.acquiredAt ?? item.timestamp,
          origin: 'transfer',
          eventId: item.eventId,
          parentLotId: part.lotId,
          ruleRefs: lotRules(part.lotId),
        },
        part.lotId ? `${part.lotId}>${baseId}` : `${baseId}#${seq}.${i}`,
      );
      dest.add(lot, part.inheritedShortfall);
    });
    if (!shortfall.isZero()) {
      const market = valuer.valueOrEstimate(
        { asset: eff.asset, quantity: shortfall.toString() },
        item.timestamp,
      );
      shortfallIssue(
        item,
        eff.fromAccountId,
        eff.asset,
        shortfall,
        market ? market.negated() : null,
        what,
      );
      dest.add(
        newLot(
          {
            accountId: eff.toAccountId,
            asset: eff.asset,
            quantity: shortfall,
            costBasis: ZERO,
            acquiredAt: item.timestamp,
            origin: 'shortfall',
            eventId: item.eventId,
            parentLotId: null,
            ruleRefs: [],
          },
          `${baseId}#${seq}.shortfall`,
        ),
      );
    }
    return parts.reduce((acc, p) => acc.plus(p.costBasis), ZERO);
  };

  // --- Apply effects ----------------------------------------------------------------------
  const apply = (item: Item, eff: Effect, seq: number): void => {
    const rules = rulesFor(item.year);
    const reportable = item.year === input.taxYear;
    const baseId = item.eventId ?? item.id;
    switch (eff.type) {
      case 'issue': {
        const { type: _t, ...rest } = eff;
        addIssue(
          { ...rest, eventIds: item.eventId ? [item.eventId] : [], taxYear: item.year },
          `${baseId}:${seq}`,
        );
        return;
      }
      case 'acquire': {
        const lot = newLot(
          {
            accountId: eff.accountId,
            asset: eff.asset,
            quantity: eff.quantity,
            costBasis: eff.costBasis,
            acquiredAt: eff.acquiredAt,
            origin: eff.origin,
            eventId: item.eventId,
            parentLotId: null,
            ruleRefs: eff.ruleRefs,
          },
          `${baseId}#${seq}`,
        );
        poolFor(eff.accountId, eff.asset).add(lot);
        adjustPhysical(eff.accountId, eff.asset, eff.quantity);
        return;
      }
      case 'dispose': {
        const pool = poolFor(eff.accountId, eff.asset);
        const use = { eventId: item.eventId, timestamp: item.timestamp, kind: eff.kind };
        const choice =
          item.eventId && (eff.kind === 'sale' || eff.kind === 'swap')
            ? pending.get(item.eventId)
            : undefined;
        if (choice && choice.lots.some(({ lotId }) => unidentifiable.has(lotId)))
          throw new IdentificationError('Synthetic shortfall units cannot be identified.');
        if (choice && (!rules.costBasis.specificIdentification || !(pool instanceof LotPool)))
          throw new IdentificationError('Specific lots require a lot-based method.');
        const { parts, shortfall } =
          choice && pool instanceof LotPool
            ? pool.takeIdentified(choice, use)
            : pool.take(eff.quantity, use);
        if (choice) pending.delete(choice.eventId);
        if (scope === 'per_user') {
          // The existing basis warning covers the pool shortfall. Only check the
          // units covered by the pool against the wallet's pre-disposal balance.
          const covered = eff.quantity.minus(shortfall);
          const walletGap = covered.minus(availableInAccount(eff.accountId, eff.asset));
          if (walletGap.greaterThan(ZERO)) {
            const quantity = walletGap.toFixed();
            addIssue(
              {
                kind: 'negative_balance',
                eventIds: item.eventId ? [item.eventId] : [],
                asset: eff.asset,
                taxYear: item.year,
                impact: { min: ZERO, max: ZERO },
                impactKnown: false,
                message: `This disposal used pooled cost basis for ${quantity} ${eff.asset} missing from the recorded balance in ${eff.accountId}. Check the account and import any missing transfers or acquisitions.`,
                params: {
                  reason: 'disposal_source_balance',
                  accountId: eff.accountId,
                  asset: eff.asset,
                  shortfall: quantity,
                },
              },
              `${item.id}:${eff.asset}:wallet:${seq}`,
            );
          }
        }
        adjustPhysical(eff.accountId, eff.asset, eff.quantity.negated());
        const all: (ConsumedPart & { shortfall: boolean })[] = parts.map((p) => ({
          ...p,
          shortfall: false,
        }));
        if (!shortfall.isZero()) {
          const pooled = pool.method === 'MOVING_AVERAGE' || pool.method === 'TOTAL_AVERAGE';
          all.push({
            lotId: null,
            quantity: shortfall,
            costBasis: ZERO,
            acquiredAt: pooled ? null : item.timestamp,
            shortfall: true,
          });
        }
        const quantities = all.map((p) => p.quantity);
        const proceeds = allocateProportionally(eff.proceeds, quantities);
        const costs = allocateProportionally(eff.sellingCosts, quantities);
        all.forEach((part, i) => {
          const p = proceeds[i] ?? ZERO;
          const c = costs[i] ?? ZERO;
          const term = termOf(rules, part.acquiredAt, item.timestamp);
          if (part.shortfall) {
            // With unpriced proceeds, p − c is 0 only for lack of a price: fall back to an
            // estimate of the units, or mark the impact unknown.
            const est = eff.proceedsKnown
              ? p.minus(c)
              : valuer.estimate(
                  { asset: eff.asset, quantity: part.quantity.toString() },
                  item.timestamp,
                );
            shortfallIssue(
              item,
              eff.accountId,
              eff.asset,
              part.quantity,
              est ? est.negated() : null,
              'Disposes of',
            );
          }
          if (!reportable) return;
          disposals.push({
            id: `${baseId}#${seq}.${i}`,
            eventId: item.eventId ?? item.id,
            kind: eff.kind,
            accountId: eff.accountId,
            asset: eff.asset,
            quantity: part.quantity,
            disposedAt: item.timestamp,
            acquiredAt: part.acquiredAt,
            taxYear: item.year,
            proceeds: p,
            proceedsSource: eff.proceedsSource,
            ...(eff.sellingCostsSource ? { sellingCostsSource: eff.sellingCostsSource } : {}),
            sellingCosts: c,
            costBasis: part.costBasis,
            gain: p.minus(c).minus(part.costBasis),
            term,
            lotId: part.lotId,
            basisShortfall: part.shortfall || part.inheritedShortfall === true,
            ...(part.averageBasis && { averageBasis: part.averageBasis }),
            ruleRefs: dedupe([
              ...eff.ruleRefs,
              ...lotRules(part.lotId),
              rules.costBasis.rule,
              rules.basisScopeRule,
              ...(term && rules.holdingPeriod ? [rules.holdingPeriod.rule] : []),
            ]),
          });
        });
        return;
      }
      case 'move': {
        moveUnits(item, eff, seq, 'Transfers');
        return;
      }
      case 'remove': {
        let removedBasis: Decimal;
        if (eff.withdrawal) {
          // Sent to the user's own wallet (the default) or not yet classified: still the
          // user's coins, so they keep their basis in the unconnected-wallets account.
          removedBasis = moveUnits(
            item,
            {
              type: 'move',
              fromAccountId: eff.accountId,
              toAccountId: UNCONNECTED_WALLETS,
              asset: eff.asset,
              quantity: eff.quantity,
            },
            seq,
            'Sends',
          );
        } else {
          // A fee that isn't a disposal: the units are gone.
          const { parts, shortfall } = poolFor(eff.accountId, eff.asset).take(eff.quantity, {
            eventId: item.eventId,
            timestamp: item.timestamp,
            kind: 'fee',
          });
          adjustPhysical(eff.accountId, eff.asset, eff.quantity.negated());
          removedBasis = parts.reduce((acc, p) => acc.plus(p.costBasis), ZERO);
          if (!shortfall.isZero())
            shortfallIssue(item, eff.accountId, eff.asset, shortfall, null, 'Sends');
        }
        if (eff.confirmedOwnWallet) return;
        const potentialGain = eff.marketValue ? eff.marketValue.minus(removedBasis) : ZERO;
        addIssue(
          {
            kind: 'unmatched_withdrawal',
            eventIds: item.eventId ? [item.eventId] : [],
            asset: eff.asset,
            taxYear: item.year,
            impact: { min: ZERO, max: potentialGain.isPositive() ? potentialGain : ZERO },
            impactKnown: eff.marketValue !== null,
            message: `${eff.quantity.toString()} ${eff.asset} left to a wallet that isn't connected. Treated as a move to your own wallet (not taxable). If it was a payment or sale, it is taxable.`,
            params: { asset: eff.asset, quantity: eff.quantity.toString() },
            // Spec §4: the default is a move to a wallet the user owns, which isn't a
            // disposal. Accepting it confirms what the engine already assumes.
            ...(eff.withdrawal && item.eventId
              ? {
                  suggestedResolution: {
                    override: {
                      eventId: item.eventId,
                      action: { type: 'classify_withdrawal' as const, as: 'own_wallet' as const },
                    },
                    confidence: 0.5,
                    message: `Confirm this went to a wallet you own. If it was sold or spent, classify it as spent instead.`,
                    params: {},
                  },
                }
              : {}),
          },
          `${baseId}:${seq}`,
        );
        return;
      }
      case 'reset': {
        const key = holdingKey(eff.accountId, eff.asset);
        const held = physical.get(key) ?? ZERO;
        const declared = eff.lots.reduce((acc, l) => acc.plus(l.quantity), ZERO);
        // Only a reallocation (the safe harbor) must match the history. An opening balance
        // stands in for history that wasn't imported, so the history can't match it.
        if (eff.reconcile && !held.equals(declared)) {
          addIssue(
            {
              kind: 'opening_position_mismatch',
              eventIds: [],
              asset: eff.asset,
              taxYear: item.year,
              impact: { min: ZERO, max: ZERO },
              impactKnown: false,
              message: `Declared lots for ${eff.asset} in ${eff.accountId} total ${declared.toString()}, but the history shows ${held.toString()} held at that time.`,
              params: {
                declared: declared.toString(),
                held: held.toString(),
                accountId: eff.accountId,
              },
            },
            item.id,
          );
        }
        const pool = poolFor(eff.accountId, eff.asset);
        pool.reset();
        if (!eff.reconcile) physical.set(key, declared);
        eff.lots.forEach((l, i) => {
          pool.add(
            newLot(
              {
                accountId: eff.accountId,
                asset: eff.asset,
                quantity: l.quantity,
                costBasis: l.costBasis,
                acquiredAt: l.acquiredAt,
                origin: 'opening_position',
                eventId: null,
                parentLotId: null,
                ruleRefs: eff.ruleRefs,
              },
              `${item.id}#${i}`,
            ),
          );
        });
        return;
      }
      case 'income': {
        if (!reportable) return;
        income.push({
          id: `${baseId}#${seq}`,
          eventId: item.eventId ?? item.id,
          accountId: eff.accountId,
          asset: eff.asset,
          incomeType: eff.incomeType,
          quantity: eff.quantity,
          receivedAt: item.timestamp,
          taxYear: item.year,
          value: eff.value,
          valueSource: eff.valueSource,
          taxable: eff.taxable,
          ruleRefs: eff.ruleRefs,
        });
        return;
      }
      case 'expense': {
        if (!reportable) return;
        expenses.push({
          id: `${baseId}#${seq}`,
          eventId: item.eventId ?? item.id,
          accountId: eff.accountId,
          asset: eff.asset,
          quantity: eff.quantity,
          paidAt: item.timestamp,
          taxYear: item.year,
          value: eff.value,
          valueSource: eff.valueSource,
          ruleRefs: eff.ruleRefs,
        });
        return;
      }
    }
  };

  // --- Run year by year (total average needs each year's acquisitions up front) ----------
  const firstYear = items.reduce((min, i) => Math.min(min, i.year), input.taxYear);
  for (let year = firstYear; year <= input.taxYear; year++) {
    const yearItems = items.filter((i) => i.year === year);
    const announced = new Map<string, { quantity: Decimal; cost: Decimal }>();
    for (const item of yearItems) {
      for (const eff of item.effects) {
        if (eff.type !== 'acquire' || methodFor(eff.asset) !== 'TOTAL_AVERAGE') continue;
        poolFor(eff.accountId, eff.asset);
        const key = poolKey(eff.accountId, eff.asset);
        const a = announced.get(key) ?? { quantity: ZERO, cost: ZERO };
        announced.set(key, {
          quantity: a.quantity.plus(eff.quantity),
          cost: a.cost.plus(eff.costBasis),
        });
      }
    }
    for (const [key, pool] of pools) {
      if (pool instanceof TotalAveragePool) {
        const a = announced.get(key) ?? { quantity: ZERO, cost: ZERO };
        pool.beginYear(a.quantity, a.cost);
      }
    }
    for (const item of yearItems) item.effects.forEach((eff, seq) => apply(item, eff, seq));
    for (const pool of pools.values()) {
      if (pool instanceof TotalAveragePool) pool.endYear();
    }
  }

  // --- Output -----------------------------------------------------------------------------
  if (pending.size)
    throw new IdentificationError(
      'Each selected trade must be a sale or swap in the ledger by the end of the report year.',
    );
  const holdings: Holding[] = [];
  for (const [key, pool] of pools) {
    const quantity = pool.quantity();
    const costBasis = pool.costBasis();
    if (quantity.isZero() && costBasis.isZero()) continue;
    const accountId = scope === 'per_account' ? (key.split('\u0000')[0] ?? null) : null;
    if (pool instanceof LotPool) pool.recordYearEndBalances();
    holdings.push({ accountId, asset: pool.asset, method: pool.method, quantity, costBasis });
  }
  holdings.sort((a, b) => cmp(a.asset, b.asset) || cmp(a.accountId ?? '', b.accountId ?? ''));

  return {
    engineVersion: ENGINE_VERSION,
    ...(choices.length ? { specificIdentifications: choices } : {}),
    rulePack: { id: pack.id, version: pack.version, status: pack.status },
    taxYear: input.taxYear,
    reportingCurrency: pack.reportingCurrency,
    timeZone,
    methods,
    disposals,
    income,
    expenses,
    lots,
    holdings,
    issues: sortIssues(issues),
    overrides: resolved.outcomes,
    summary: summarize(pack, { disposals, income, expenses }, timeZone),
  };
}

/**
 * Coins withdrawn to the user's own wallet (the default until classified as spent) are
 * parked in `UNCONNECTED_WALLETS`. A later deposit of the same asset with no user-supplied
 * basis or date most likely brings them back, so that part becomes a move out of the
 * virtual account and keeps its original basis and acquisition date, instead of arriving
 * at a basis of 0. Rewritten before any year runs, so total-average pools are announced
 * only the deposits that really are new acquisitions.
 */
function routeReturningDeposits(items: Item[]): void {
  const parked = new Map<AssetId, Decimal>();
  for (const item of items) {
    let returned: { asset: AssetId; back: Decimal; rest: Decimal } | null = null;
    const next: Effect[] = [];
    for (const eff of item.effects) {
      if (eff.type === 'remove' && eff.withdrawal) {
        parked.set(eff.asset, (parked.get(eff.asset) ?? ZERO).plus(eff.quantity));
      } else if (eff.type === 'acquire' && eff.returnable) {
        const available = parked.get(eff.asset) ?? ZERO;
        const back = available.lessThan(eff.quantity) ? available : eff.quantity;
        if (back.greaterThan(ZERO)) {
          parked.set(eff.asset, available.minus(back));
          const rest = eff.quantity.minus(back);
          returned = { asset: eff.asset, back, rest };
          next.push({
            type: 'move',
            fromAccountId: UNCONNECTED_WALLETS,
            toAccountId: eff.accountId,
            asset: eff.asset,
            quantity: back,
          });
          if (rest.greaterThan(ZERO)) next.push({ ...eff, quantity: rest });
          continue;
        }
      }
      next.push(eff);
    }
    if (returned) {
      const { asset, back, rest } = returned;
      item.effects = next.flatMap((eff): Effect[] => {
        if (eff.type !== 'issue' || eff.kind !== 'missing_basis' || eff.asset !== asset) {
          return [eff];
        }
        if (!rest.greaterThan(ZERO)) return [];
        const share = rest.dividedBy(rest.plus(back));
        return [
          {
            ...eff,
            impact: { min: eff.impact.min.times(share), max: eff.impact.max.times(share) },
            message: `Cost basis unknown for ${rest.toString()} ${asset} received from an external wallet; assumed 0. (${back.toString()} more were matched to coins sent earlier to your own wallet and keep their basis.)`,
            params: { ...eff.params, quantity: rest.toString(), returned: back.toString() },
          },
        ];
      });
    } else {
      item.effects = next;
    }
  }
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dedupe(ids: RuleId[]): RuleId[] {
  return [...new Set(ids)];
}
