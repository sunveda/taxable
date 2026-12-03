import { fiatAsset, sum, ZERO, type Decimal, type TradeEvent } from '@svdt/domain';
import { calculate } from './engine';
import { indexLots } from './lot-history';
import type { AverageBasis, CalculationInput, CalculationResult, Override } from './types';

export interface ProposedSale {
  accountId: string;
  asset: string;
  quantity: string;
  proceeds: string;
  currency: string;
  sellingFee?: string | undefined;
  asOf: string;
}

export type DisposalPreview = ReturnType<typeof previewDisposal>;

function serializeAverageBasis(basis: AverageBasis): AverageBasis<string> {
  if (basis.method === 'MOVING_AVERAGE')
    return {
      method: basis.method,
      poolQuantity: basis.poolQuantity.toFixed(),
      poolCost: basis.poolCost.toFixed(),
    };
  return {
    method: basis.method,
    openingQuantity: basis.openingQuantity.toFixed(),
    openingCost: basis.openingCost.toFixed(),
    acquiredQuantity: basis.acquiredQuantity.toFixed(),
    acquiredCost: basis.acquiredCost.toFixed(),
    unitCost: basis.unitCost.toFixed(),
  };
}

// A report can use an arrival or shortfall timestamp as a fallback. A partner preview
// should only label a holding period when the underlying acquisition date is recorded.
function lotsWithRecordedDates(
  input: CalculationInput,
  result: CalculationResult,
  overrides: readonly Override[],
  asset: string,
) {
  const datedDeposits = new Set<string>();
  for (const event of input.events) {
    if (event.kind === 'external_deposit' && event.received.asset === asset && event.acquiredAt)
      datedDeposits.add(event.id);
  }
  const applied = new Set(
    result.overrides.filter((row) => row.status === 'applied').map((row) => row.overrideId),
  );
  for (const correction of overrides) {
    if (
      correction.action.type === 'set_cost_basis' &&
      correction.action.acquiredAt &&
      applied.has(correction.id)
    )
      datedDeposits.add(correction.eventId);
  }
  const recorded = new Set<string>();
  // The engine records acquisitions before any child lots moved out of them.
  for (const lot of indexLots(result.lots).values()) {
    if (!lot || lot.asset !== asset || lot.origin === 'shortfall') continue;
    if (lot.origin === 'transfer' && (!lot.parentLotId || !recorded.has(lot.parentLotId))) continue;
    if (lot.origin === 'external_deposit' && (!lot.eventId || !datedDeposits.has(lot.eventId)))
      continue;
    recorded.add(lot.id);
  }
  return recorded;
}

/** The input ledger and valuation sources must already be limited to the proposed instant. */
export function previewDisposal(input: CalculationInput, body: ProposedSale) {
  // Put the proposed sale after existing events with the same instant and engine rank.
  const ids = new Set(input.events.map((event) => event.id));
  const lastId = input.events.reduce((last, event) => (event.id > last ? event.id : last), '');
  const fiat = fiatAsset(body.currency);
  const sale: TradeEvent = {
    kind: 'trade',
    id: lastId + ':preview',
    accountId: body.accountId,
    timestamp: body.asOf,
    sent: { asset: body.asset, quantity: body.quantity },
    received: { asset: fiat, quantity: body.proceeds },
    ...(body.sellingFee && { fee: { asset: fiat, quantity: body.sellingFee } }),
  };
  const overrides = (input.overrides ?? []).filter((o) => ids.has(o.eventId));
  const result = calculate({
    ...input,
    events: [...input.events, sale],
    overrides,
  });
  const disposals = result.disposals.filter(
    (row) => row.eventId === sale.id && row.kind === 'sale',
  );
  const total = (field: 'proceeds' | 'sellingCosts' | 'costBasis' | 'gain') =>
    sum(disposals.map((row) => row[field])).toFixed();
  const recordedDates =
    result.rulePack.id === 'us'
      ? lotsWithRecordedDates(input, result, overrides, body.asset)
      : null;
  const gains = new Map<'short' | 'long' | null, Decimal>();
  const lines = disposals.map((row) => {
    const known = !!row.lotId && recordedDates?.has(row.lotId);
    const term = known ? row.term : null;
    if (recordedDates) gains.set(term, (gains.get(term) ?? ZERO).plus(row.gain));
    return {
      quantity: row.quantity.toFixed(),
      proceeds: row.proceeds.toFixed(),
      sellingCosts: row.sellingCosts.toFixed(),
      costBasis: row.costBasis.toFixed(),
      gain: row.gain.toFixed(),
      lotId: row.lotId,
      acquiredAt: known ? row.acquiredAt : null,
      term,
      basisShortfall: row.basisShortfall,
      ...(row.averageBasis && { averageBasis: serializeAverageBasis(row.averageBasis) }),
    };
  });
  const holdingPeriodGains = recordedDates
    ? {
        short: gains.get('short')?.toFixed() ?? null,
        long: gains.get('long')?.toFixed() ?? null,
        unknown: gains.get(null)?.toFixed() ?? null,
      }
    : null;
  return {
    hypothetical: true as const,
    asOf: body.asOf,
    jurisdiction: result.rulePack.id,
    taxYear: result.taxYear,
    reportingCurrency: result.reportingCurrency,
    timeZone: result.timeZone,
    accountId: body.accountId,
    asset: body.asset,
    quantity: body.quantity,
    proceeds: total('proceeds'),
    sellingCosts: total('sellingCosts'),
    costBasis: total('costBasis'),
    gain: total('gain'),
    basisShortfall: disposals.some((row) => row.basisShortfall),
    holdingPeriodGains,
    lines,
    issues: result.issues.map(({ kind, asset, message, params }) => ({
      kind,
      asset,
      params,
      message:
        kind === 'missing_acquisition_date'
          ? `The acquisition date for the deposit of ${params['quantity']} ${asset} is unknown. If this sale uses those units, their holding period is unknown.`
          : message,
    })),
  };
}
