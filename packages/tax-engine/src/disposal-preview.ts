import { fiatAsset, sum, ZERO, type Decimal, type TradeEvent } from '@svdt/domain';
import { IdentificationError } from './identification';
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
  compareWithoutSelections?: boolean | undefined;
  asOf: string;
}

type Estimate = ReturnType<typeof estimateDisposal>;
export type DisposalPreview = Estimate & { withoutSelections?: Estimate };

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
function lotAcquisitions(
  input: CalculationInput,
  result: CalculationResult,
  overrides: readonly Override[],
  asset: string,
  ledgerIds: ReadonlySet<string>,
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
  const acquisitions = new Map<string, { hasRecordedDate: boolean; eventId: string | null }>();
  // An ambiguous ID cannot identify a source. The engine emits parents before child lots.
  for (const lot of indexLots(result.lots).values()) {
    if (!lot || lot.asset !== asset || lot.origin === 'shortfall') continue;
    if (lot.origin === 'transfer') {
      const parent = lot.parentLotId && acquisitions.get(lot.parentLotId);
      if (parent) acquisitions.set(lot.id, parent);
      continue;
    }
    acquisitions.set(lot.id, {
      hasRecordedDate:
        lot.origin !== 'external_deposit' ||
        (lot.eventId !== null && datedDeposits.has(lot.eventId)),
      eventId:
        lot.origin !== 'opening_position' && lot.eventId !== null && ledgerIds.has(lot.eventId)
          ? lot.eventId
          : null,
    });
  }
  return acquisitions;
}

/** The input ledger and valuation sources must already be limited to the proposed instant. */
export function previewDisposal(
  input: CalculationInput,
  body: ProposedSale,
  matchedTransfers: readonly MatchedTransfer[] = [],
): DisposalPreview {
  if (!body.compareWithoutSelections) return estimateDisposal(input, body, matchedTransfers);
  const { specificIdentifications, ...standard } = input;
  if (!specificIdentifications?.length || input.rulePack.id !== 'us')
    throw new IdentificationError('Comparison requires recorded US lot selections.');
  // Evaluate the requested replay first. An invalid schedule must never fall back
  // to a standard preview. Both paths use the very same prepared ledger.
  const selected = estimateDisposal(input, body, matchedTransfers);
  return { ...selected, withoutSelections: estimateDisposal(standard, body, matchedTransfers) };
}

type MatchedTransfer = { transferId: string; withdrawalId: string; depositId: string };

function estimateDisposal(
  input: CalculationInput,
  body: ProposedSale,
  matchedTransfers: readonly MatchedTransfer[],
) {
  // Put the proposed sale after existing events with the same instant and engine rank.
  const ids = new Set(input.events.map((event) => event.id));
  // A client cannot select lots for the synthetic sale by guessing its generated ID.
  if (input.specificIdentifications?.some((choice) => !ids.has(choice.eventId)))
    throw new IdentificationError('Every selected trade must exist by the proposed sale time.');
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
  const acquisitions =
    result.rulePack.id === 'us' ? lotAcquisitions(input, result, overrides, body.asset, ids) : null;
  const gains = new Map<'short' | 'long' | null, Decimal>();
  const lines = disposals.map((row) => {
    const acquisition = row.lotId ? acquisitions?.get(row.lotId) : undefined;
    const term = acquisition?.hasRecordedDate ? row.term : null;
    if (acquisitions) gains.set(term, (gains.get(term) ?? ZERO).plus(row.gain));
    return {
      quantity: row.quantity.toFixed(),
      proceeds: row.proceeds.toFixed(),
      sellingCosts: row.sellingCosts.toFixed(),
      costBasis: row.costBasis.toFixed(),
      gain: row.gain.toFixed(),
      lotId: row.lotId,
      acquiredAt: acquisition?.hasRecordedDate ? row.acquiredAt : null,
      acquisitionEventId: acquisition?.eventId ?? null,
      term,
      basisShortfall: row.basisShortfall,
      ...(row.averageBasis && { averageBasis: serializeAverageBasis(row.averageBasis) }),
    };
  });
  const holdingPeriodGains = acquisitions
    ? {
        short: gains.get('short')?.toFixed() ?? null,
        long: gains.get('long')?.toFixed() ?? null,
        unknown: gains.get(null)?.toFixed() ?? null,
      }
    : null;
  const transferSources = new Map<string, string[]>();
  for (const { transferId, withdrawalId, depositId } of matchedTransfers) {
    // An ambiguous generated ID cannot identify a particular pair of ledger entries.
    transferSources.set(
      transferId,
      transferSources.has(transferId) ? [] : [withdrawalId, depositId],
    );
  }
  return {
    hypothetical: true as const,
    replayedTrades: result.specificIdentifications?.length ?? 0,
    asOf: body.asOf,
    jurisdiction: result.rulePack.id,
    taxYear: result.taxYear,
    costBasisMethod: result.methods[body.asset] ?? null,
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
    issues: result.issues.map(({ kind, asset, message, params, eventIds }) => ({
      sourceEventIds: [
        ...new Set(
          eventIds.filter((id) => ids.has(id)).flatMap((id) => transferSources.get(id) ?? [id]),
        ),
      ],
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
