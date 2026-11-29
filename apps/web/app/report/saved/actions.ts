'use server';

import { redirect } from 'next/navigation';
import { ApiError, snapshotIdPattern } from '../../../lib/api-types';
import { reportForSession } from '../../../lib/data';
import { getSession } from '../../../lib/session';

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
