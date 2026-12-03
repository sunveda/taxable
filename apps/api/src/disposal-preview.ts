import { fiatAsset, sum, type TradeEvent } from '@svdt/domain';
import { calculate, type CalculationInput } from '@svdt/tax-engine';
import type { z } from '@hono/zod-openapi';
import type { DisposalPreviewBody } from './schemas';

export function previewDisposal(
  input: CalculationInput,
  body: z.infer<typeof DisposalPreviewBody>,
) {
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
    jurisdiction: body.jurisdiction,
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
