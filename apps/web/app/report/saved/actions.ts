'use server';

import { redirect } from 'next/navigation';
import { ApiError, snapshotIdPattern } from '../../../lib/api-types';
import { reportForSession, workspaceReportRequest } from '../../../lib/data';
import { getSession } from '../../../lib/session';
import { getBackend } from '../../../lib/backend';
import { calculateForSession } from '../../../lib/calculation-inputs';
import { sameYearChoices } from '../identify/prior';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';

export async function saveReplayedReport(form: FormData) {
  const [id] = form.getAll('reportId');
  const [source] = form.getAll('source');
  if (
    form.getAll('reportId').length !== 1 ||
    form.getAll('source').length !== 1 ||
    typeof id !== 'string' ||
    !snapshotIdPattern.test(id) ||
    typeof source !== 'string' ||
    !snapshotIdPattern.test(source) ||
    id === source
  )
    redirect('/report/saved?error=archive');
  const session = await getSession();
  const backend = getBackend();
  const choices = await sameYearChoices(backend, session, source);
  if (!choices) redirect('/report/saved?error=changed');
  try {
    const result = await calculateForSession(backend, session, {
      ...workspaceReportRequest(session),
      specificIdentifications: choices,
      archiveReportId: id,
    });
    if (
      result.provenance?.reportId !== id ||
      !result.specificIdentifications ||
      canonicalJson(result.specificIdentifications) !== canonicalJson(choices)
    )
      throw new ApiError(409, 'report_changed', 'The reviewed selections were not confirmed.');
  } catch (error) {
    redirect(
      '/report/saved?error=' +
        (error instanceof ApiError &&
        ['report_changed', 'invalid_lot_identification'].includes(error.code)
          ? 'changed'
          : 'archive'),
    );
  }
  redirect('/report/saved?saved=' + id);
}

export async function saveReport(form: FormData) {
  const id = form.get('reportId');
  if (typeof id !== 'string' || !snapshotIdPattern.test(id))
    redirect('/report/saved?error=archive');
  const session = await getSession();
  try {
    await reportForSession(session, id);
  } catch (error) {
    redirect(
      '/report/saved?error=' +
        (error instanceof ApiError && error.code === 'report_changed' ? 'changed' : 'archive'),
    );
  }
  redirect('/report/saved?saved=' + id);
}
