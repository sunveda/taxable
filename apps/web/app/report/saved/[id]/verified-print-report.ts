import { type Calculation, snapshotIdPattern } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';

export async function verifiedPrintReport(userId: string, id: string) {
  const backend = getBackend();
  if (backend.mode === 'demo' || !snapshotIdPattern.test(id)) return null;
  const report = await backend
    .downloadSavedCalculation(userId, id, true)
    .then((response) =>
      response.status === 200 ? (response.json() as Promise<Calculation>) : null,
    )
    .catch(() => null);
  return report?.provenance?.reportId === id ? report : null;
}
