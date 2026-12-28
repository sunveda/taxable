import { savedZone } from './total-contributors';
import {
  explainJapaneseDisposalTotal,
  explainUsTermTotal,
  type UsTermTotalExplanation,
  explainJapaneseTotal,
  type JapaneseTotalExplanation,
  explainUsOrdinaryIncome,
  type UsOrdinaryIncomeExplanation,
} from './record-total-explanation';
import { z } from '@hono/zod-openapi';
import { getRulePack } from '@svdt/rule-packs';
import { type FormTotalExplanation, explainFormTotal } from './form-total-explanation';
import type { LedgerEvent } from '@svdt/domain';
import type { TransferMatch } from '@svdt/importers';
import type { CalculationResult } from '@svdt/tax-engine';
import { traceLotHistory } from '@svdt/tax-engine';
import { correctionsBySource } from '@svdt/tax-engine/report-provenance';
import { selectFigure, selectFormTotal, selectRecordTotal } from '@svdt/tax-engine/figure-path';
import { savedLotBalance } from './report-lots';
import { verifyReport } from './report-provenance';
import { decimal, valuationSource } from './schemas';

const row = z.record(z.string(), z.unknown());
const sourceRow = z.looseObject({
  id: z.string(),
  eventId: z.string(),
  ruleRefs: z.array(z.string()),
});
const lot = z.looseObject({
  id: z.string(),
  eventId: z.string().nullable(),
  parentLotId: z.string().nullable(),
  yearEnd: savedLotBalance,
  ruleRefs: z.array(z.string()),
});
const match = z.looseObject({
  transferId: z.string(),
  withdrawalId: z.string(),
  depositId: z.string(),
});
const archive = z.object({
  timeZone: savedZone,
  taxYear: z.number().int().min(1000).max(9999).optional().catch(undefined),
  reportingCurrency: z.string(),
  rulePack: z.object({ id: z.string(), version: z.string(), status: z.string() }),
  disposals: z.array(sourceRow.extend({ lotId: z.string().nullable() })),
  income: z.array(sourceRow),
  expenses: z.array(sourceRow),
  lots: z.array(lot),
  summary: z.object({ form8949: z.array(z.looseObject({ disposalId: z.string() })).optional() }),
  transferMatches: z.array(match),
  correctionHistory: z.array(z.object({ eventId: z.string() })).optional(),
});

type SourceLedger = readonly { event: LedgerEvent; importId: string }[];
type SourceMatches = readonly Pick<TransferMatch, 'transferId' | 'withdrawalId' | 'depositId'>[];

/** Preserve only import references reachable from the report's recorded rows. */
export function collectSavedSources(
  ledger: SourceLedger,
  report: Pick<CalculationResult, 'disposals' | 'income' | 'expenses' | 'lots'>,
  matches: SourceMatches,
) {
  const referenced = new Set<string>();
  for (const rows of [report.disposals, report.income, report.expenses, report.lots]) {
    for (const row of rows) if (row.eventId !== null) referenced.add(row.eventId);
  }
  for (const lot of report.lots) {
    for (const use of lot.yearEnd?.reductions ?? []) {
      if (use.eventId !== null) referenced.add(use.eventId);
    }
  }
  return collectReferencedSources(ledger, referenced, matches);
}

export function collectReferencedSources(
  ledger: SourceLedger,
  referenced: Set<string>,
  matches: SourceMatches,
) {
  if (!referenced.size) return {};
  for (const item of matches) {
    if (referenced.has(item.transferId)) {
      referenced.add(item.withdrawalId);
      referenced.add(item.depositId);
    }
  }
  return Object.fromEntries(
    ledger
      .filter(({ event }) => referenced.has(event.id) && event.sourceRef)
      .map(({ event, importId }) => [event.id, { importId, sourceRef: event.sourceRef! }] as const),
  );
}

export const ExplainFigureQuery = z
  .object({
    path: z
      .string()
      .max(160)
      .refine(
        (path) =>
          selectFigure(path) !== null ||
          selectFormTotal(path) !== null ||
          selectRecordTotal(path) !== null,
        'Expected a JSON Pointer to a supported saved figure',
      )
      .openapi({ example: '/summary/form8949/0/gain' }),
    offset: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,9})$/)
      .optional(),
  })
  .refine(
    ({ path, offset }) =>
      offset === undefined || selectFormTotal(path) !== null || selectRecordTotal(path) !== null,
    'Only supported totals have paged contributors',
  );

const valuationInput = z.object({
  field: z.enum(['proceeds', 'sellingCosts', 'value']),
  amount: decimal,
  source: valuationSource.nullable(),
});

// Keep the saved amounts. A rounded form line can refer to two distinct valuations.
function valuationInputs(
  target: NonNullable<ReturnType<typeof selectFigure>>,
  record: Record<string, unknown> | undefined,
  currency: string,
) {
  if (!record) return [];
  const inputs: z.infer<typeof valuationInput>[] = [];
  const add = (field: z.infer<typeof valuationInput>['field']) => {
    const amount = decimal.safeParse(record[field]);
    if (!amount.success) return;
    const parsed = valuationSource.safeParse(record[field + 'Source']);
    let source = parsed.success ? parsed.data : null;
    const leg = source?.kind === 'trade_implied' ? source.from : source;
    if (leg && 'quote' in leg && leg.quote.currency !== currency) source = null;
    if (source?.kind === 'non_taxable' && target.collection !== 'income') source = null;
    if (source?.kind === 'stated_proceeds' && field !== 'proceeds') source = null;
    inputs.push({ field, amount: amount.data, source });
  };
  if (target.field === 'value') add('value');
  if (target.field === 'sellingCosts') add('sellingCosts');
  if (target.field === 'proceeds' || target.field === 'gain') {
    add('proceeds');
    if (target.collection === 'summary/form8949' || target.field === 'gain') add('sellingCosts');
  }
  return inputs;
}

export const FigureExplanation = z
  .object({
    reportId: z.string(),
    path: z.string(),
    value: z.string(),
    unit: z.string(),
    reportingCurrency: z.string(),
    timeZone: z.string().optional(),
    taxYear: z.number().int().optional(),
    valuationInputs: z.array(valuationInput).optional(),
    row: row,
    disposal: row.nullable(),
    lotHistory: z.object({
      status: z.enum(['recorded', 'incomplete', 'not_applicable']),
      lots: z.array(row),
    }),
    sourceTransactions: z.array(
      z.object({
        eventId: z.string(),
        correctionCount: z.number().int().positive().optional(),
        currentLedgerHref: z.string(),
        archivedSourceHref: z.string().nullable(),
      }),
    ),
    transferMatches: z.array(match),
    rulePack: archive.shape.rulePack,
    rules: z.array(
      z.object({
        id: z.string(),
        citation: z
          .object({
            summary: z.string(),
            source: z.string(),
            url: z.string().optional(),
            reviewStatus: z.enum(['draft', 'reviewed']),
          })
          .nullable(),
      }),
    ),
  })
  .openapi('SavedFigureExplanation');

export function matchingRulePack({ id, version }: { id: string; version: string }) {
  const pack = id === 'us' || id === 'jp' ? getRulePack(id) : undefined;
  return pack?.version === version ? pack : undefined;
}

/** Follow references from the verified output. Never rerun the engine to explain an archived figure. */
export function explainSavedFigure(
  raw: unknown,
  reportId: string,
  userId: string,
  path: string,
  sourceRefs: Record<string, unknown> | null,
  offset = 0,
):
  | z.infer<typeof FigureExplanation>
  | z.infer<typeof FormTotalExplanation>
  | z.infer<typeof UsOrdinaryIncomeExplanation>
  | z.infer<typeof UsTermTotalExplanation>
  | z.infer<typeof JapaneseTotalExplanation>
  | null {
  const { payload } = verifyReport(raw, reportId);
  const record = selectRecordTotal(path);
  if (record?.kind === 'us_term_total')
    return explainUsTermTotal(payload, reportId, path, record.bucket, record.field, offset);
  if (record?.kind === 'us_ordinary_income')
    return explainUsOrdinaryIncome(payload, reportId, path, offset);
  if (record?.collection === 'disposals')
    return explainJapaneseDisposalTotal(payload, reportId, path, record.field, offset);
  if (record) return explainJapaneseTotal(payload, reportId, path, record.collection, offset);
  const total = selectFormTotal(path);
  if (total) return explainFormTotal(payload, reportId, path, total, offset);
  const report = archive.parse(payload);
  const target = selectFigure(path);
  if (!target) return null;
  const { collection, index, field } = target;
  const form = collection === 'summary/form8949';
  const selected = form ? report.summary.form8949?.[index] : report[collection][index];
  if (!selected) return null;
  const value = target.yearEnd ? report.lots[index]?.yearEnd?.[target.field] : selected[field];
  if (typeof value !== 'string') return null;

  let disposal;
  if (form) {
    const candidates = report.disposals.filter((entry) => entry.id === selected.disposalId);
    if (candidates.length === 1) disposal = candidates[0];
  } else if (collection === 'disposals') {
    disposal = report.disposals[index];
  }
  const originatingRow = form ? disposal : report[collection][index];
  const inputs = valuationInputs(target, originatingRow, report.reportingCurrency);
  const lotId = collection === 'lots' ? report.lots[index]!.id : disposal?.lotId;
  const { trail, complete } =
    lotId != null ? traceLotHistory(report.lots, lotId) : { trail: [], complete: true };
  let status: 'recorded' | 'incomplete' | 'not_applicable' = 'not_applicable';
  if (
    (form && !disposal) ||
    !complete ||
    disposal?.basisShortfall === true ||
    trail.some((entry) => entry.origin === 'shortfall')
  )
    status = 'incomplete';
  else if (lotId != null) status = 'recorded';
  const eventIds = new Set<string>();
  const ruleIds = new Set<string>();
  if (originatingRow) {
    if (typeof originatingRow.eventId === 'string') eventIds.add(originatingRow.eventId);
    for (const id of originatingRow.ruleRefs) ruleIds.add(id);
  }
  for (const entry of trail) {
    if (entry.eventId !== null) eventIds.add(entry.eventId);
    for (const id of entry.ruleRefs) ruleIds.add(id);
  }
  // Uses explain only the selected closing balance. Parent lots can have unrelated later sales.
  if (target.yearEnd) {
    for (const use of report.lots[index]!.yearEnd?.reductions ?? []) {
      if (use.eventId !== null) eventIds.add(use.eventId);
    }
  }
  const transferMatches = report.transferMatches.filter((m) => eventIds.has(m.transferId));
  for (const m of transferMatches) {
    eventIds.delete(m.transferId);
    eventIds.add(m.withdrawalId);
    eventIds.add(m.depositId);
  }
  const corrections = correctionsBySource(report.correctionHistory, report.transferMatches);
  const versionedPack = matchingRulePack(report.rulePack);
  if (form && versionedPack) ruleIds.add(versionedPack.reportRounding.rule);
  return {
    reportId,
    path,
    value,
    unit: field === 'quantity' ? z.string().parse(selected.asset) : report.reportingCurrency,
    reportingCurrency: report.reportingCurrency,
    ...(report.timeZone && { timeZone: report.timeZone }),
    ...(report.taxYear !== undefined && { taxYear: report.taxYear }),
    row: selected,
    ...(inputs.length && { valuationInputs: inputs }),
    disposal: disposal ?? null,
    lotHistory: { status, lots: trail },
    transferMatches,
    sourceTransactions: [...eventIds].map((eventId) => ({
      eventId,
      ...(corrections.has(eventId) && { correctionCount: corrections.get(eventId)!.length }),
      archivedSourceHref:
        sourceRefs && Object.hasOwn(sourceRefs, eventId)
          ? '/v1/users/' +
            encodeURIComponent(userId) +
            '/calculations/' +
            reportId +
            '/sources?' +
            new URLSearchParams({ eventId })
          : null,
      currentLedgerHref:
        '/v1/users/' +
        encodeURIComponent(userId) +
        '/events?' +
        new URLSearchParams({ eventId, includeSourceRows: 'true' }),
    })),
    rulePack: report.rulePack,
    rules: [...ruleIds].map((id) => {
      const rule =
        versionedPack && Object.hasOwn(versionedPack.rules, id)
          ? versionedPack.rules[id]
          : undefined;
      if (!rule) return { id, citation: null };
      const { summary, source, url, reviewStatus } = rule;
      return { id, citation: { summary, source, url, reviewStatus } };
    }),
  };
}
