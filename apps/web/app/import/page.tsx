import { getRulePack, resolveTimeZone } from '@svdt/rule-packs';
import Link from 'next/link';
import { brokerCopy } from '../broker-statements/copy';
import { csvImporters } from '@svdt/importers';
import type { Metadata } from 'next';
import { getBackend } from '../../lib/backend';
import { dateTime } from '../../lib/format';
import { ImportHistory } from './import-history';
import { t } from '../../lib/i18n';
import { getSession } from '../../lib/session';
import { RetryImportRead } from './retry-import-read';
import { ImportForm } from './import-form';

export const metadata: Metadata = { title: 'Import' };

export default async function ImportPage() {
  const session = await getSession();
  const tr = t(session.lang).importPage;
  const backend = getBackend();
  const imports = await backend.listImports(session.userId, !backend.readOnly).catch(() => null);
  // Formats for this country's users first.
  const formats = [...csvImporters]
    .sort(
      (a, b) =>
        Number(b.markets.includes(session.jurisdiction)) -
        Number(a.markets.includes(session.jurisdiction)),
    )
    .map((i) => ({
      id: i.id,
      name: i.name,
      requiredColumns: i.requiredColumns,
      exactColumns: !!i.exactColumns,
      verified: i.format.status === 'verified',
    }));
  const accounts = [...new Set(imports?.map((entry) => entry.accountName))];
  const tz = resolveTimeZone(getRulePack(session.jurisdiction), session.timeZone);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{tr.title}</h1>
          {!backend.readOnly && <p className="muted">{tr.intro}</p>}
          <Link href="/broker-statements">{brokerCopy(session.lang).title}</Link>
        </div>
      </div>
      {!backend.readOnly && (
        <section className="card">
          <ImportForm
            timeZone={tz}
            lang={session.lang}
            formats={formats}
            accounts={accounts}
            history={
              imports
                ?.filter(({ id }) => backend.mode !== 'demo' || id !== 'demo-import')
                .map(
                  ({
                    id,
                    accountName,
                    importerId,
                    sha256,
                    createdAt,
                    warningCount,
                    upserted,
                    writeDetails,
                    hasConflictReport,
                  }) => ({
                    id,
                    accountName,
                    importerId,
                    displayDate: dateTime(createdAt, session.lang, tz),
                    warningCount,
                    ...(upserted !== undefined && { upserted }),
                    ...(writeDetails && { writeDetails }),
                    ...(hasConflictReport && { hasConflictReport }),
                    ...(sha256 && { sha256 }),
                  }),
                ) ?? null
            }
          />
        </section>
      )}
      <section className="card">
        <h2 id="history">{tr.history}</h2>
        {imports === null ? (
          <RetryImportRead
            message={tr.historyUnavailable}
            retryLabel={tr.retryHistory}
            pendingLabel={tr.reloadingHistory}
          />
        ) : (
          <ImportHistory
            key={imports.length === 0 ? 'empty' : 'populated'}
            imports={imports.map((entry) => ({
              hasConflictReport: entry.hasConflictReport === true,
              ...(!backend.readOnly && entry.sha256 && { sha256: entry.sha256 }),
              receipt: {
                id: entry.id,
                accountName: entry.accountName,
                filename: entry.filename,
                importerId: entry.importerId,
                createdAt: entry.createdAt,
                stats: {
                  rows: entry.stats.rows,
                  imported: entry.stats.imported,
                  skipped: entry.stats.skipped,
                },
                ...(entry.upserted !== undefined && { upserted: entry.upserted }),
                ...(entry.writeDetails && { writeDetails: entry.writeDetails }),
                warningCount: entry.warningCount,
              },
              displayDate: dateTime(entry.createdAt, session.lang, tz),
            }))}
            canCheck={!backend.readOnly}
            accounts={accounts}
            lang={session.lang}
          />
        )}
      </section>
    </>
  );
}
