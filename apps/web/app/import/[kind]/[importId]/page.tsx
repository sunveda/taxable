import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { t } from '../../../../lib/i18n';
import { getSession } from '../../../../lib/session';
import { ConflictRow } from '../../conflict-row';
import { WARNINGS_PER_PAGE, WarningRows } from '../../warning-rows';

export const metadata: Metadata = { title: 'Import details' };

export default async function SavedImportDetails({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; importId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { importId, kind } = await params;
  if (kind !== 'warnings' && kind !== 'conflicts') notFound();
  const query = await searchParams;
  const page = Number(query.page ?? 1);
  const offset = (page - 1) * WARNINGS_PER_PAGE;
  if (
    Array.isArray(query.page) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    offset > 1_000_000_000
  )
    notFound();
  const session = await getSession();
  const tr = t(session.lang).importPage;
  const backend = getBackend();
  const args = [session.userId, importId, offset, WARNINGS_PER_PAGE] as const;
  const result = await (
    kind === 'warnings'
      ? backend.getImportWarnings(...args).then((page) => ({ ...page, kind: 'warnings' as const }))
      : backend
          .getImportConflicts(...args)
          .then((page) => ({ ...page, kind: 'conflicts' as const }))
  ).catch((error: unknown) => {
    if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
    throw error;
  });
  const href = (n: number) => `/import/${kind}/${encodeURIComponent(importId)}?page=${n}`;
  const last = Math.max(1, Math.ceil(result.total / WARNINGS_PER_PAGE));
  if (page > last) redirect(href(last));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{kind === 'warnings' ? tr.warnings : tr.skippedWrites}</h1>
          <p className="muted">
            {result.accountName}
            {result.filename && ` · ${result.filename}`}
          </p>
        </div>
        <Link href="/import#history">{tr.history}</Link>
      </div>
      <section className="card">
        {result.total > 0 ? (
          <>
            <div className="row">
              {page > 1 && (
                <Link href={href(page - 1)}>
                  {kind === 'warnings' ? tr.previousWarnings : tr.previousConflicts}
                </Link>
              )}
              <span>
                {(kind === 'warnings' ? tr.warningRange : tr.conflictRange)(
                  offset + 1,
                  offset + result.data.length,
                  result.total,
                )}
              </span>
              {page < last && (
                <Link href={href(page + 1)}>
                  {kind === 'warnings' ? tr.nextWarnings : tr.nextConflicts}
                </Link>
              )}
            </div>
            {result.kind === 'warnings' ? (
              <WarningRows warnings={result.data} lang={session.lang} />
            ) : (
              <ul className="small">
                {result.data.map((item, i) => (
                  <ConflictRow key={i} eventId={item.eventId} detail={item} lang={session.lang} />
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="empty">{kind === 'warnings' ? tr.noWarnings : tr.noConflicts}</p>
        )}
      </section>
    </>
  );
}
