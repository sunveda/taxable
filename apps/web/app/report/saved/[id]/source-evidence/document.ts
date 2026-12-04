import type { ArchivedSourceRows, SavedFigure } from '../../../../../lib/api-types';

export function sourceEvidenceDocument(
  reportId: string,
  source: ArchivedSourceRows,
  explanation?: SavedFigure,
  version: '1' | '2' = '1',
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
  // Unversioned links keep the original document and its pinned digest.
  const { eventId, importId, filename, sha256, sourceRows } = source;
  return {
    eventId,
    importId,
    filename,
    sha256,
    sourceRows,
    reportId,
    figure,
    ...(version === '2' && source.importerId !== undefined && { importerId: source.importerId }),
  };
}
