import Link from 'next/link';
import { getSession } from '../../../lib/session';
import { t } from '../../../lib/i18n';
import { reviewCopy } from './copy';
import { ReportReview } from './report-review';

export default async function CompareReports() {
  const session = await getSession();
  const tr = reviewCopy(session.lang);
  return (
    <>
      <Link href="/report">{t(session.lang).nav.report}</Link>
      <h1>{tr.title}</h1>
      <p>{tr.intro}</p>
      <p>{tr.trust}</p>
      <ReportReview lang={session.lang} />
    </>
  );
}
