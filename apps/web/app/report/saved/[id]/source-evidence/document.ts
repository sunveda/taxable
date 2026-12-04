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
  // These fields form the downloadable evidence and its historical digest.
  const { eventId, importId, filename, sha256, sourceRows } = source;
  return { eventId, importId, filename, sha256, sourceRows, reportId, figure };
}
