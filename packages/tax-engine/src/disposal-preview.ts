import { fiatAsset, sum, type TradeEvent } from '@svdt/domain';
import { calculate } from './engine';
import type { CalculationInput } from './types';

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
  const result = calculate({
    ...input,
    events: [...input.events, sale],
    overrides: (input.overrides ?? []).filter((o) => ids.has(o.eventId)),
  });
  const disposals = result.disposals.filter(
    (row) => row.eventId === sale.id && row.kind === 'sale',
  );
  const total = (field: 'proceeds' | 'sellingCosts' | 'costBasis' | 'gain') =>
    sum(disposals.map((row) => row[field])).toFixed();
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
    lines: disposals.map((row) => ({
      quantity: row.quantity.toFixed(),
      proceeds: row.proceeds.toFixed(),
      sellingCosts: row.sellingCosts.toFixed(),
      costBasis: row.costBasis.toFixed(),
      gain: row.gain.toFixed(),
      lotId: row.lotId,
      acquiredAt: row.acquiredAt,
      term: row.term,
      basisShortfall: row.basisShortfall,
    })),
    issues: result.issues.map(({ kind, asset, message }) => ({ kind, asset, message })),
  };
}
