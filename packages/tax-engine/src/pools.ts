import { Decimal, dec, ZERO, parseInstant, type AssetId } from '@svdt/domain';
import type { CostBasisMethod } from '@svdt/rule-packs';
import { IdentificationError } from './identification';
import type {
  SpecificIdentification,
  AverageBasis,
  ConsumedPart,
  Lot,
  LotReduction,
} from './types';

type LotUse = Pick<LotReduction, 'kind' | 'timestamp' | 'eventId'>;

/**
 * Basis state for one pool: a single asset, either in one account (`per_account` scope)
 * or across all of a person's accounts (`per_user` scope).
 */
export interface Pool {
  readonly asset: AssetId;
  readonly method: CostBasisMethod;
  quantity(): Decimal;
  costBasis(): Decimal;
  add(lot: Lot, inheritedShortfall?: boolean): void;
  /**
   * Removes `quantity` units. Any units the pool can't cover come back as `shortfall`
   * and the caller decides how to treat them (negative balance).
   */
  take(quantity: Decimal, use: LotUse): { parts: ConsumedPart[]; shortfall: Decimal };
  /** Discards all state (used when an opening position replaces it). */
  reset(): void;
}

interface OpenLot {
  basisShortfall: boolean;
  lot: Lot;
  remaining: Decimal;
  remainingBasis: Decimal;
  reductions: LotReduction[];
  /** Cost per unit, fixed at acquisition: partial consumption keeps the ratio. */
  unitCost: Decimal;
  acquiredMs: number;
  seq: number;
}

/**
 * FIFO, LIFO and HIFO: specific lots, consumed in a method-defined order.
 *
 * Lots are kept in consumption order as they're added (binary insertion), so `take()`
 * only walks from the front instead of re-sorting every open lot on every disposal.
 */
export class LotPool implements Pool {
  private lots: OpenLot[] = [];
  private seq = 0;

  constructor(
    readonly asset: AssetId,
    readonly method: 'FIFO' | 'LIFO' | 'HIFO',
  ) {}

  quantity(): Decimal {
    return this.lots.reduce((acc, l) => acc.plus(l.remaining), ZERO);
  }

  costBasis(): Decimal {
    return this.lots.reduce((acc, l) => acc.plus(l.remainingBasis), ZERO);
  }

  add(lot: Lot, inheritedShortfall = false): void {
    if (lot.quantity.isZero()) return;
    const open: OpenLot = {
      basisShortfall: lot.origin === 'shortfall' || inheritedShortfall,
      lot,
      remaining: lot.quantity,
      remainingBasis: lot.costBasis,
      reductions: [],
      unitCost: lot.costBasis.dividedBy(lot.quantity),
      acquiredMs: parseInstant(lot.acquiredAt),
      seq: this.seq++,
    };
    // Upper bound: insert after every lot that is consumed no later than this one.
    let lo = 0;
    let hi = this.lots.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.compare(open, this.lots[mid]!) < 0) hi = mid;
      else lo = mid + 1;
    }
    this.lots.splice(lo, 0, open);
  }

  take(quantity: Decimal, use: LotUse): { parts: ConsumedPart[]; shortfall: Decimal } {
    const parts: ConsumedPart[] = [];
    let needed = quantity;
    let consumed = 0;
    for (const open of this.lots) {
      if (needed.isZero()) break;
      const used = Decimal.min(needed, open.remaining);
      parts.push(this.consume(open, used, use));
      needed = needed.minus(used);
      if (open.remaining.isZero()) consumed++;
    }
    // Only a prefix can be fully consumed, because lots are taken in order.
    if (consumed > 0) this.lots.splice(0, consumed);
    return { parts, shortfall: needed };
  }

  private consume(open: OpenLot, used: Decimal, use: LotUse): ConsumedPart {
    // Use the exact remaining basis on full consumption so no dust is left behind.
    const basis = used.equals(open.remaining)
      ? open.remainingBasis
      : open.remainingBasis.times(used).dividedBy(open.remaining);
    open.remaining = open.remaining.minus(used);
    open.remainingBasis = open.remainingBasis.minus(basis);
    if (!open.remaining.isZero()) {
      // Fully consumed lots leave the pool. The retained journal only describes open lots.
      open.reductions.push({
        ...use,
        quantity: used,
        costBasis: basis,
        remainingQuantity: open.remaining,
        remainingCostBasis: open.remainingBasis,
      });
    }
    return {
      lotId: open.lot.id,
      inheritedShortfall: open.basisShortfall,
      quantity: used,
      costBasis: basis,
      acquiredAt: open.lot.acquiredAt,
    };
  }

  /** Validate every request against this wallet before changing any balance. */
  takeIdentified(choice: SpecificIdentification, use: LotUse) {
    const byId = new Map(this.lots.map((open) => [open.lot.id, open]));
    const selected = choice.lots.map(({ lotId, quantity }) => {
      const open = byId.get(lotId);
      const used = dec(quantity);
      if (!open || open.remaining.lt(used))
        throw new IdentificationError(
          'A selected lot is unavailable or has insufficient units in this wallet at the trade time.',
        );
      const left = open.remaining.minus(used);
      if (!left.plus(used).eq(open.remaining) || !open.remaining.minus(left).eq(used))
        throw new IdentificationError(
          'The selected quantity exceeds the supported calculation precision.',
        );
      return { open, used };
    });
    const parts = selected.map(({ open, used }) => this.consume(open, used, use));
    // Selected lots can be anywhere in the queue. Preserve the original order of survivors.
    this.lots = this.lots.filter((open) => !open.remaining.isZero());
    return { parts, shortfall: ZERO };
  }

  /** Called once, after the final event. Keep the exact remainder after partial uses and transfers. */
  recordYearEndBalances(): void {
    for (const { lot, remaining, remainingBasis, reductions } of this.lots) {
      lot.yearEnd = { quantity: remaining, costBasis: remainingBasis, reductions };
    }
  }

  reset(): void {
    this.lots = [];
  }

  /** Negative when `a` is consumed before `b`. Ties fall back to insertion order. */
  private compare(a: OpenLot, b: OpenLot): number {
    const byAcquired = a.acquiredMs - b.acquiredMs || a.seq - b.seq;
    switch (this.method) {
      case 'FIFO':
        return byAcquired;
      case 'LIFO':
        return -byAcquired;
      case 'HIFO':
        return b.unitCost.comparedTo(a.unitCost) || byAcquired;
    }
  }
}

/** 移動平均法: the average unit cost is recomputed on every acquisition. */
export class MovingAveragePool implements Pool {
  readonly method = 'MOVING_AVERAGE';
  private qty: Decimal = ZERO;
  private cost: Decimal = ZERO;

  constructor(readonly asset: AssetId) {}

  quantity(): Decimal {
    return this.qty;
  }

  costBasis(): Decimal {
    return this.cost;
  }

  add(lot: Lot): void {
    this.qty = this.qty.plus(lot.quantity);
    this.cost = this.cost.plus(lot.costBasis);
  }

  take(quantity: Decimal): { parts: ConsumedPart[]; shortfall: Decimal } {
    const used = Decimal.min(quantity, this.qty);
    const shortfall = quantity.minus(used);
    if (used.isZero()) return { parts: [], shortfall };
    const averageBasis: AverageBasis = {
      method: this.method,
      poolQuantity: this.qty,
      poolCost: this.cost,
    };
    const basis = used.equals(this.qty) ? this.cost : this.cost.times(used).dividedBy(this.qty);
    this.qty = this.qty.minus(used);
    this.cost = this.cost.minus(basis);
    return {
      parts: [{ lotId: null, quantity: used, costBasis: basis, acquiredAt: null, averageBasis }],
      shortfall,
    };
  }

  reset(): void {
    this.qty = ZERO;
    this.cost = ZERO;
  }
}

/**
 * 総平均法: one average unit cost per calendar year,
 *   (opening cost + cost of the year's acquisitions) / (opening units + units acquired).
 * Every disposal in the year uses that average, so the engine must announce the year's
 * acquisitions up front via `beginYear`. Closing cost = closing units × average.
 */
export class TotalAveragePool implements Pool {
  readonly method = 'TOTAL_AVERAGE';
  private qty: Decimal = ZERO;
  private cost: Decimal = ZERO;
  private basis: Extract<AverageBasis, { method: 'TOTAL_AVERAGE' }> = {
    method: 'TOTAL_AVERAGE',
    openingQuantity: ZERO,
    openingCost: ZERO,
    acquiredQuantity: ZERO,
    acquiredCost: ZERO,
    unitCost: ZERO,
  };
  private added: Decimal = ZERO;

  constructor(readonly asset: AssetId) {}

  beginYear(acquiredQuantity: Decimal, acquiredCost: Decimal): void {
    const totalQty = this.qty.plus(acquiredQuantity);
    const totalCost = this.cost.plus(acquiredCost);
    this.basis = {
      method: this.method,
      openingQuantity: this.qty,
      openingCost: this.cost,
      acquiredQuantity,
      acquiredCost,
      unitCost: totalQty.isZero() ? ZERO : totalCost.dividedBy(totalQty),
    };
    this.added = ZERO;
  }

  endYear(): void {
    if (!this.added.equals(this.basis.acquiredQuantity)) {
      throw new Error(
        `TotalAveragePool(${this.asset}): acquisitions applied (${this.added.toString()}) differ from those announced (${this.basis.acquiredQuantity.toString()})`,
      );
    }
    this.cost = this.qty.times(this.basis.unitCost);
  }

  quantity(): Decimal {
    return this.qty;
  }

  /** Mid-year this is provisional; it is exact after `endYear`. */
  costBasis(): Decimal {
    return this.qty.times(this.basis.unitCost);
  }

  add(lot: Lot): void {
    this.qty = this.qty.plus(lot.quantity);
    this.added = this.added.plus(lot.quantity);
  }

  take(quantity: Decimal): { parts: ConsumedPart[]; shortfall: Decimal } {
    const used = Decimal.min(quantity, this.qty);
    const shortfall = quantity.minus(used);
    if (used.isZero()) return { parts: [], shortfall };
    this.qty = this.qty.minus(used);
    return {
      parts: [
        {
          lotId: null,
          quantity: used,
          costBasis: used.times(this.basis.unitCost),
          acquiredAt: null,
          averageBasis: this.basis,
        },
      ],
      shortfall,
    };
  }

  reset(): void {
    this.qty = ZERO;
    this.cost = ZERO;
  }
}

export function createPool(asset: AssetId, method: CostBasisMethod): Pool {
  switch (method) {
    case 'FIFO':
    case 'LIFO':
    case 'HIFO':
      return new LotPool(asset, method);
    case 'MOVING_AVERAGE':
      return new MovingAveragePool(asset);
    case 'TOTAL_AVERAGE':
      return new TotalAveragePool(asset);
  }
}
