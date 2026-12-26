import { snapshotIdPattern, type SavedReportComparison } from '../../../../../lib/api-types';
import type { Backend } from '../../../../../lib/backend';
import { selectedInputs } from '../../../../../lib/calculation-inputs';
import { workspaceReportRequest } from '../../../../../lib/data';
import type { Session } from '../../../../../lib/session';
import { sameYearChoices } from '../../../identify/prior';

export async function previewInputs(
  backend: Backend,
  session: Session,
  id: string,
  replay: boolean,
) {
  if (backend.mode !== 'api') return null;
  const choices = replay ? await sameYearChoices(backend, session, id) : null;
  if (replay && !choices) return null;
  return selectedInputs(
    session,
    {
      ...workspaceReportRequest(session),
      ...(choices ? { specificIdentifications: choices } : {}),
    },
    backend.mode,
  );
}

export function matchesPreview(
  preview: SavedReportComparison,
  id: string,
  after: string | undefined,
  selectionCount: number | undefined,
) {
  const confirmed = preview.lotSelections;
  return (
    preview.before === id &&
    typeof preview.after === 'string' &&
    snapshotIdPattern.test(preview.after) &&
    (!after || preview.after === after) &&
    (!selectionCount ||
      (confirmed?.unchanged === true &&
        confirmed.before === selectionCount &&
        confirmed.after === selectionCount))
  );
}
