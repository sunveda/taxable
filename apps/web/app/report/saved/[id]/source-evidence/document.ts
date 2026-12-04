import type { ArchivedSourceRows, SavedFigure } from '../../../../../lib/api-types';

export function sourceEvidenceDocument(
  reportId: string,
  source: ArchivedSourceRows,
  explanation?: SavedFigure,
) {
  const figure = explanation && {
    path: explanation.path,
    value: explanation.value,
    unit: explanation.unit,
    rulePack: explanation.rulePack,
    rules: explanation.rules,
    sourceTransactions: explanation.sourceTransactions.map(({ eventId, archivedSourceHref }) => ({
      eventId,
      hasArchivedRows: Boolean(archivedSourceHref),
    })),
  };
  return { ...source, reportId, figure };
}
