import { dec } from '@svdt/domain';
import { lotSchedules, originalLotSchedule } from '@svdt/importers/accountant-csv';
import { z } from 'zod';
import { specificIdentifications } from './schemas';
import { verifyReport } from './report-provenance';

export const savedLotBalance = z
  .object({
    quantity: z.string(),
    costBasis: z.string(),
    reductions: z
      .array(
        z.object({
          eventId: z.string().nullable(),
          timestamp: z.string(),
          kind: z.enum(['sale', 'swap', 'spend', 'fee', 'transfer']),
          quantity: z.string(),
          costBasis: z.string(),
          remainingQuantity: z.string(),
          remainingCostBasis: z.string(),
        }),
      )
      .optional(),
  })
  .optional();

const amounts = {
  quantity: z.string(),
  costBasis: z.string(),
};
const schedules = z.object({
  engineVersion: z.string(),
  specificIdentifications: specificIdentifications.optional(),
  holdings: z.array(
    z.object({
      ...amounts,
      accountId: z.string().nullable(),
      asset: z.string(),
      method: z.string(),
    }),
  ),
  lots: z.array(
    z.object({
      ...amounts,
      id: z.string(),
      eventId: z.string().nullable(),
      parentLotId: z.string().nullable(),
      accountId: z.string(),
      asset: z.string(),
      acquiredAt: z.string(),
      origin: z.string(),
      ruleRefs: z.array(z.string()),
      yearEnd: savedLotBalance,
    }),
  ),
});

function amount(text: string) {
  if (!/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text))
    throw new Error('Invalid decimal in the saved lot schedule.');
  const value = dec(text);
  if (!value.isFinite()) throw new Error('Invalid decimal in the saved lot schedule.');
  return value;
}

function checkReductions({ lots, engineVersion }: z.infer<typeof schedules>) {
  let checked = 0;
  for (const lot of lots) {
    const balance = lot.yearEnd;
    if (!balance) continue;
    if (!balance.reductions) {
      if (!/^0\.[0-9]\.\d+$/.test(engineVersion))
        throw new Error('Missing reduction history for an open lot.');
      continue;
    }
    let quantity = amount(lot.quantity);
    let cost = amount(lot.costBasis);
    for (const use of balance.reductions) {
      const used = amount(use.quantity);
      if (!used.gt(0) || !used.lt(quantity))
        throw new Error('Invalid partial quantity in the saved lot schedule.');
      const basis = amount(use.costBasis);
      if (!basis.eq(cost.times(used).dividedBy(quantity)))
        throw new Error('The cost allocated to a lot reduction does not reconcile.');
      quantity = quantity.minus(used);
      cost = cost.minus(basis);
      if (!quantity.eq(amount(use.remainingQuantity)) || !cost.eq(amount(use.remainingCostBasis)))
        throw new Error('A recorded lot reduction does not reconcile.');
    }
    if (!quantity.eq(amount(balance.quantity)) || !cost.eq(amount(balance.costBasis)))
      throw new Error('A year-end lot balance does not reconcile.');
    checked++;
  }
  return checked;
}

/** Compare the downloaded files in their original order, without replaying the ledger. */
export function checkReportLots(
  report: unknown,
  expectedId: string,
  files: {
    holdings: Uint8Array;
    lots: Uint8Array;
    reductions: Uint8Array | null;
    identifications?: Uint8Array | null;
  },
) {
  const { payload, provenance } = verifyReport(report, expectedId);
  const parsed = schedules.safeParse(payload);
  if (!parsed.success) throw new Error('This report lacks valid lot schedules.');
  const { lots, holdings, engineVersion } = parsed.data;
  const expected = lotSchedules(parsed.data);
  if (!Buffer.from(expected.holdings).equals(files.holdings))
    throw new Error('holdings.csv differs from the saved calculation.');
  const legacy = !Buffer.from(expected.lots).equals(files.lots);
  if (
    legacy &&
    (!/^0\.[0-8]\.\d+$/.test(engineVersion) ||
      lots.some((lot) => lot.yearEnd) ||
      !Buffer.from(originalLotSchedule(lots)).equals(files.lots))
  )
    throw new Error('lots.csv differs from the saved calculation.');
  if (expected.identifications === null) {
    if (files.identifications != null) throw new Error('Unexpected lot-identifications.csv.');
  } else {
    if (!files.identifications) throw new Error('The package is missing lot-identifications.csv.');
    if (!Buffer.from(expected.identifications).equals(files.identifications))
      throw new Error('lot-identifications.csv differs from the saved calculation.');
  }
  if (expected.reductions === null) {
    if (files.reductions !== null) throw new Error('Unexpected lot-reductions.csv.');
  } else {
    if (files.reductions === null) throw new Error('The package is missing lot-reductions.csv.');
    if (!Buffer.from(expected.reductions).equals(files.reductions))
      throw new Error('lot-reductions.csv differs from the saved calculation.');
  }
  return {
    reportId: provenance.reportId,
    holdingsCompared: holdings.length,
    ...(expected.identifications
      ? { identifiedLotRowsCompared: expected.identificationsCount }
      : {}),
    lotsCompared: lots.length,
    reductionsCompared: expected.reductionsCount,
    balancesReconciled: checkReductions(parsed.data),
  };
}
