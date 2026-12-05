import { correctionSchedule } from '@svdt/importers/accountant-csv';
import { z } from 'zod';
import { verifyReport } from './report-provenance';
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

export function checkReportCorrections(report: unknown, csv: Uint8Array, expectedReportId: string) {
  const { payload, provenance } = verifyReport(report, expectedReportId);
  // Schema parsing can reorder object keys. The CSV contains the archived action JSON verbatim.
  if (!hasScheduleFields(payload))
    throw new Error('This report lacks a valid transaction correction schedule.');
  if (!Buffer.from(correctionSchedule(payload)).equals(csv))
    throw new Error('The transaction correction CSV differs from the saved calculation.');
  return { reportId: provenance.reportId, outcomesCompared: payload.overrides.length };
}
