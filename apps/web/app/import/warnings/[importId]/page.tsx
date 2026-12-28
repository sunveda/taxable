import type { Metadata } from 'next';
import { warningCodes, warningLinePattern } from '@svdt/importers';
import Form from 'next/form';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ApiError } from '../../../../lib/api-types';
import { getBackend } from '../../../../lib/backend';
import { t } from '../../../../lib/i18n';
import { getSession } from '../../../../lib/session';
import { DownloadWarningPage } from '../../download-warning-page';
import { RetryImportRead } from '../../retry-import-read';
import { WARNINGS_PER_PAGE, WarningRows } from '../../warning-rows';

export const metadata: Metadata = { title: 'Import warnings' };

export default async function SavedWarnings({
  params,
  searchParams,
}: {
  params: Promise<{ importId: string }>;
  searchParams: Promise<{
    page?: string | string[];
    code?: string | string[];
    line?: string | string[];
  }>;
}) {
  const { importId } = await params;
  const query = await searchParams;
  const code = warningCodes.find((value) => value === query.code);
  if (query.code && !code) notFound();
  if (Array.isArray(query.line) || (query.line && !warningLinePattern.test(query.line))) notFound();
  const line = query.line ? Number(query.line) : undefined;
  const filters = new URLSearchParams();
  if (code) filters.set('code', code);
  if (line) filters.set('line', String(line));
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
    .getImportWarnings(session.userId, importId, offset, WARNINGS_PER_PAGE, code, line)
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 404 || error.status === 400)) notFound();
      if (
        error instanceof TypeError ||
        (error instanceof ApiError &&
          (error.status === 408 || error.status === 429 || error.status >= 500))
      )
        return null;
      throw error;
    });
  const header = (
    <div className="page-head">
      <div>
        <h1>{tr.warnings}</h1>
        {result && (
          <p className="muted">
            <Link
              href={{ pathname: '/transactions', query: { account: result.accountName } }}
              prefetch={false}
              aria-label={tr.accountTransactions(result.accountName)}
            >
              {result.accountName}
            </Link>
            {result.filename && ` · ${result.filename}`}
          </p>
        )}
      </div>
      <Link href="/import#history">{tr.history}</Link>
    </div>
  );
  if (!result)
    return (
      <>
        {header}
        <section className="card">
          <RetryImportRead
            message={tr.savedWarningsUnavailable}
            retryLabel={tr.retryWarnings}
            pendingLabel={tr.reloadingWarnings}
          />
        </section>
      </>
    );
  const path = `/import/warnings/${encodeURIComponent(importId)}`;
  const href = (n: number) =>
    path + '?' + new URLSearchParams({ page: String(n), ...Object.fromEntries(filters) });
  const confirmed =
    result.code === code &&
    result.line === line &&
    (line === undefined || result.data.every((row) => row.line === line));
  const counts = confirmed ? result.countsByCode : undefined;
  const total = counts && Object.values(counts).reduce((sum, n) => sum + n, 0);
  const last = Math.max(1, Math.ceil(result.total / WARNINGS_PER_PAGE));
  if (confirmed && page > last) redirect(href(last));
  return (
    <>
      {header}
      <section className="card">
        <Form key={filters.toString()} action={path} className="row">
          <label>
            {tr.warningType}
            <select name="code" defaultValue={code ?? ''}>
              <option value="">
                {total === undefined
                  ? tr.allWarningTypes
                  : tr.warningTypeCount(tr.allWarningTypes, total)}
              </option>
              {warningCodes.map((value) => (
                <option key={value} value={value}>
                  {counts
                    ? tr.warningTypeCount(tr.warningTypeNames[value], counts[value] ?? 0)
                    : tr.warningTypeNames[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {tr.warningLine}
            <input
              type="text"
              inputMode="numeric"
              name="line"
              pattern={warningLinePattern.source}
              defaultValue={query.line ?? ''}
              aria-describedby="warning-line-help"
            />
          </label>
          <button type="submit">{tr.applyWarningFilter}</button>
          {(code || line) && <Link href={path}>{tr.clearWarningFilters}</Link>}
        </Form>
        <p className="muted small" id="warning-line-help">
          {tr.warningLineHelp}
        </p>
        {confirmed && (
          <>
            <div className="row" style={{ marginTop: 16, marginBottom: 8 }}>
              <DownloadWarningPage
                importId={importId}
                page={page}
                pageSize={WARNINGS_PER_PAGE}
                result={result}
                label={tr.downloadWarningPage}
              />
              <a
                className="button secondary receipt-download"
                style={{ textAlign: 'center' }}
                download
                href={path + '/export' + (filters.size ? '?' + filters : '')}
              >
                {tr.downloadWarningCsv}
              </a>
            </div>
            <p className="muted small">{tr.warningCsvDetails}</p>
          </>
        )}
        {!confirmed ? (
          <p className="notice error" role="alert">
            {tr.unsupportedWarningFilter}
          </p>
        ) : result.total > 0 ? (
          <>
            <div className="row">
              {page > 1 && <Link href={href(page - 1)}>{tr.previousWarnings}</Link>}
              <span>{tr.warningRange(offset + 1, offset + result.data.length, result.total)}</span>
              {page < last && <Link href={href(page + 1)}>{tr.nextWarnings}</Link>}
            </div>
            {last > 1 && (
              <Form key={href(page)} action={path} className="row" style={{ marginTop: 12 }}>
                {code && <input type="hidden" name="code" value={code} />}
                {line && <input type="hidden" name="line" value={line} />}
                <label>
                  {tr.warningPage(last)}
                  <input
                    type="number"
                    min={1}
                    max={last}
                    required
                    name="page"
                    defaultValue={page}
                  />
                </label>
                <button type="submit" className="secondary">
                  {tr.goToWarningPage}
                </button>
              </Form>
            )}
            <WarningRows
              importId={line && !code ? undefined : importId}
              offset={offset}
              warnings={result.data}
              account={result.accountName}
              lang={session.lang}
            />
          </>
        ) : (
          <p className="empty">
            {line ? tr.noMatchingLine : code ? tr.noMatchingWarnings : tr.noWarnings}
          </p>
        )}
      </section>
    </>
  );
}
