import { isDeepStrictEqual } from 'node:util';
import { z } from '@hono/zod-openapi';
import { explainSavedFigure, FigureExplanation } from './report-explanation';

const evidenceSchema = FigureExplanation.pick({ reportId: true }).extend({
  eventId: z.string().min(1),
  figure: FigureExplanation.pick({ path: true, value: true, unit: true }).extend({
    rulePack: FigureExplanation.shape.rulePack.optional(),
    sourceTransactions: z.array(z.object({ eventId: z.string() })).optional(),
  }),
});

export function checkFigureEvidence(evidence: unknown, report: unknown) {
  const parsed = evidenceSchema.safeParse(evidence);
  if (!parsed.success) throw new Error('Expected a figure-linked source evidence download.');
  const { reportId, eventId, figure } = parsed.data;
  // The offline comparison uses report values and transaction IDs only. No user-scoped links are needed.
  const saved = explainSavedFigure(report, reportId, '', figure.path, null);
  if (!saved || saved.value !== figure.value || saved.unit !== figure.unit)
    throw new Error('Figure path, exact value or unit does not match the saved calculation.');

  const eventIds = saved.sourceTransactions.map((source) => source.eventId);
  if (!eventIds.includes(eventId))
    throw new Error('The selected transaction does not support this saved figure.');
  if (figure.rulePack && !isDeepStrictEqual(figure.rulePack, saved.rulePack))
    throw new Error('Rule pack does not match the saved calculation.');
  if (
    figure.sourceTransactions &&
    !isDeepStrictEqual(
      figure.sourceTransactions.map((source) => source.eventId).sort(),
      eventIds.sort(),
    )
  )
    throw new Error('The linked transaction IDs do not match the saved calculation.');
  return { reportId, eventId, path: saved.path, value: saved.value, unit: saved.unit };
}
