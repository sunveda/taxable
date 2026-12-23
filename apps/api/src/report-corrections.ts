import { correctionSchedule, correctionSourceSchedule } from '@svdt/importers/accountant-csv';
import { z } from 'zod';
import { correctionSourceRows } from '@svdt/tax-engine/report-provenance';
import { checkSourceCsv } from './report-source-csv';
import { digest, verifyReport } from './report-provenance';
import { CalculationSchema } from './schemas';

// Demo archives also use string identifiers for corrections and revocations.
const scheduleFields = z.object({
  overrides: CalculationSchema.shape.overrides,
  correctionHistory: z
    .array(
      z.object({
        id: z.string(),
        author: z.string(),
        createdAt: z.string(),
        note: z.string().optional(),
        action: z.looseObject({ type: z.string(), overrideId: z.string().optional() }),
      }),
    )
    .optional(),
});

function hasScheduleFields(value: unknown): value is z.infer<typeof scheduleFields> {
  return scheduleFields.safeParse(value).success;
}

export function checkReportCorrections(
  report: unknown,
  csv: Uint8Array,
  expectedReportId: string,
  sourceIndex?: Uint8Array | null,
) {
  const { payload, provenance } = verifyReport(report, expectedReportId);
  // Schema parsing can reorder object keys. The CSV contains the archived action JSON verbatim.
  if (!hasScheduleFields(payload))
    throw new Error('This report lacks a valid transaction correction schedule.');
  if (!Buffer.from(correctionSchedule(payload)).equals(csv))
    throw new Error('The transaction correction CSV differs from the saved calculation.');
  const result = { reportId: provenance.reportId, outcomesCompared: payload.overrides.length };
  // An explicit null means the package directory has no source-index file.
  if (sourceIndex === undefined) return result;
  if (sourceIndex === null && !('correctionSourceEventIds' in payload))
    return { ...result, sourceLinksCompared: 0 };
  const sources = correctionSources.safeParse(payload);
  if (!sources.success) throw new Error('This report lacks archived correction source references.');
  const rows = correctionSourceRows(sources.data);
  if (sourceIndex === null) {
    if (rows.length) throw new Error('The package is missing correction-sources.csv.');
  } else if (!Buffer.from(correctionSourceSchedule(rows)).equals(sourceIndex))
    throw new Error('The correction source CSV differs from the saved calculation.');
  return { ...result, sourceLinksCompared: rows.length };
}

const correctionSources = z.object({
  correctionHistory: z.array(z.object({ id: z.string(), eventId: z.string() })),
  correctionSourceEventIds: z.array(z.string()),
  transferMatches: z.array(
    z.object({ transferId: z.string(), withdrawalId: z.string(), depositId: z.string() }),
  ),
});
const evidenceSelection = z.object({
  reportId: z.string(),
  eventId: z.string(),
  figure: z.undefined().optional(),
});

export function checkCorrectionSource(
  evidence: unknown,
  report: unknown,
  csv: Uint8Array,
  expectedReportId: string,
  correctionId: string,
  expectedEvidenceDigest: string,
) {
  const { payload } = verifyReport(report, expectedReportId);
  const selection = evidenceSelection.safeParse(evidence);
  if (!selection.success || selection.data.reportId !== expectedReportId)
    throw new Error('Expected transaction evidence from the selected report.');
  if (digest(evidence) !== expectedEvidenceDigest)
    throw new Error('The evidence document differs from the selected archived source.');
  const sources = correctionSources.safeParse(payload);
  const { eventId } = selection.data;
  const link =
    sources.success && correctionId
      ? correctionSourceRows(sources.data, correctionId).find(
          (row) => row.sourceEventId === eventId,
        )
      : undefined;
  if (!link) throw new Error('This saved report does not link the correction to that source.');
  return {
    reportId: expectedReportId,
    correctionId,
    eventId,
    correctionEventId: link.eventId,
    sourceRole: link.sourceRole,
    ...checkSourceCsv(evidence, csv),
  };
}
