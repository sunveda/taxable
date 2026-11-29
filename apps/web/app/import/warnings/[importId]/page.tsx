import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { t } from '../../../../lib/i18n';
import { getSession } from '../../../../lib/session';
import { SavedWarningRows } from '../../saved-warning-rows';
import { WARNINGS_PER_PAGE } from '../../warning-rows';

export const metadata: Metadata = { title: 'Import warnings' };

export default async function SavedWarnings({
  params,
  searchParams,
}: {
  params: Promise<{ importId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const { importId } = await params;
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
  const result = await getBackend()
    .getImportWarnings(session.userId, importId, offset, WARNINGS_PER_PAGE)
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
      throw error;
    });
  const href = (n: number) => `/import/warnings/${encodeURIComponent(importId)}?page=${n}`;
  const last = Math.max(1, Math.ceil(result.total / WARNINGS_PER_PAGE));
  if (page > last) redirect(href(last));
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{tr.warnings}</h1>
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
              {page > 1 && <Link href={href(page - 1)}>{tr.previousWarnings}</Link>}
              <span>{tr.warningRange(offset + 1, offset + result.data.length, result.total)}</span>
              {page < last && <Link href={href(page + 1)}>{tr.nextWarnings}</Link>}
            </div>
            <SavedWarningRows key={importId} page={page} result={result} lang={session.lang} />
          </>
        ) : (
          <p className="empty">{tr.noWarnings}</p>
        )}
      </section>
    </>
  );
}
