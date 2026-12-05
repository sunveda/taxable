import Link from 'next/link';
import { selectFigure } from '@svdt/tax-engine/figure-path';
import { OriginalRows } from '../../../../original-rows';
import { getBackend } from '../../../../../lib/backend';
import {
  snapshotIdPattern,
  type ArchivedSourceRows,
  type Calculation,
} from '../../../../../lib/api-types';
import { savedReportFilename, sourceEvidenceFilename } from '../download-filenames';
import { hash } from 'node:crypto';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { sourceEvidenceDocument } from '../source-evidence/document';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { AverageBasisEvidence } from '../../../average-basis';
import { Fragment } from 'react';
import { BrokerSources } from './broker-sources';
import { FigureList, figurePageSize } from './figure-list';

export default async function SavedFigures({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ path?: string; section?: string; offset?: string; event?: string }>;
}) {
  const { id } = await params;
  const { path, section, offset = '0', event } = await searchParams;
  const { userId, lang } = await getSession();
  const backend = getBackend();
  const labels = t(lang);
  const tr = labels.report;
  const pathname = '/report/saved/' + id + '/figures';
  const header = (
    <>
      <h1>{tr.figures}</h1>
      <p>
        <Link href="/report/saved">{tr.history}</Link>
      </p>
    </>
  );
  const invalid = (
    <>
      {header}
      <p role="alert">{backend.mode === 'demo' ? tr.archiveDemo : tr.figuresUnavailable}</p>
    </>
  );
  if (backend.mode === 'demo' || !snapshotIdPattern.test(id)) return invalid;
  if (path === undefined) {
    if (
      typeof offset !== 'string' ||
      !/^(0|[1-9]\d{0,8})$/.test(offset) ||
      (section !== undefined && typeof section !== 'string')
    )
      return invalid;
    const report = await backend
      .downloadSavedCalculation(userId, id, true)
      .then((r) => r.json() as Promise<Calculation>)
      .catch(() => null);
    if (!report || report.provenance?.reportId !== id) return invalid;
    return (
      <>
        {header}
        <p>
          {tr.reportId} <code className="figure-id">{id}</code>
        </p>
        {!!report.correctionSourceEventIds?.length && (
          <details className="report-download">
            <summary>{tr.correctionSources}</summary>
            <ul>
              {report.correctionSourceEventIds.map((eventId) => (
                <li key={eventId}>
                  <a
                    href={
                      `/report/saved/${id}/source-evidence?` +
                      new URLSearchParams({ eventId, version: '2' })
                    }
                    download
                  >
                    <code>{eventId}</code>
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
        <BrokerSources report={report} reportId={id} lang={lang} />
        <FigureList
          report={report}
          section={section}
          lang={lang}
          offset={Number(offset)}
          pathname={pathname}
        />
      </>
    );
  }
  const selected = typeof path === 'string' && path.length <= 160 ? selectFigure(path) : null;
  if (!selected) return invalid;
  const figure = await backend.explainFigure(userId, id, path).catch(() => null);
  if (!figure || figure.reportId !== id || figure.path !== path) return invalid;
  const sourceRef = figure.sourceTransactions.find((s) => s.eventId === event);
  let source: ArchivedSourceRows | null = null;
  if (event && sourceRef?.archivedSourceHref)
    source = await backend.savedSource(userId, id, event).catch(() => null);
  const disposal = figure.disposal;
  const selectedSource =
    source &&
    source.eventId === event &&
    typeof source.sha256 === 'string' &&
    snapshotIdPattern.test(source.sha256)
      ? source
      : null;
  // The command is copied into a shell. Quote the archived ID as one literal argument.
  const importerArgument =
    selectedSource?.importerId === undefined
      ? ''
      : " '" + selectedSource.importerId.replaceAll("'", "'\\''") + "'";
  const evidenceVersion = '2';
  const evidenceDigest =
    selectedSource &&
    hash(
      'sha256',
      canonicalJson(sourceEvidenceDocument(id, selectedSource, figure, evidenceVersion)),
    );
  return (
    <>
      {header}
      <p>
        <Link
          prefetch={false}
          href={{
            pathname,
            query: {
              section: selected.collection,
              offset: Math.floor(selected.index / figurePageSize) * figurePageSize,
            },
          }}
        >
          {tr.figures}
        </Link>{' '}
        · <code className="figure-id">{id}</code>
      </p>
      <section className="card">
        <h2>{tr[selected.field]}</h2>
        <p className="num">
          <strong>
            {figure.value} {figure.unit}
          </strong>
        </p>
        <code>{path}</code>
        <details>
          <summary>{tr.savedRow}</summary>
          <pre className="figure-json">{JSON.stringify(figure.row, null, 2)}</pre>
        </details>
        {disposal?.averageBasis && (
          <>
            <h3>{tr.averageCost(labels.method[disposal.averageBasis.method])}</h3>
            <AverageBasisEvidence d={disposal} currency={figure.reportingCurrency} lang={lang} />
          </>
        )}
        {disposal && selected.collection === 'summary/form8949' && (
          <details>
            <summary>{tr.unroundedDisposal}</summary>
            <dl className="breakdown">
              {(['proceeds', 'sellingCosts', 'costBasis', 'gain'] as const).map((field) => (
                <Fragment key={field}>
                  <dt>{tr[field]}</dt>
                  <dd>
                    {disposal[field]} {figure.reportingCurrency}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </details>
        )}
      </section>
      {figure.lotHistory.status !== 'not_applicable' && (
        <section className="card">
          <h2>{tr.lotHistory}</h2>
          {figure.lotHistory.status === 'incomplete' && <p>{tr.incompleteLotHistory}</p>}
          <ol>
            {figure.lotHistory.lots.map((lot) => (
              <li key={lot.id}>
                <time dateTime={lot.acquiredAt}>{lot.acquiredAt}</time> · {lot.accountId} ·{' '}
                {lot.quantity} {lot.asset} · {tr.costBasis} {lot.costBasis}{' '}
                {figure.reportingCurrency}
              </li>
            ))}
          </ol>
        </section>
      )}
      {figure.sourceTransactions.length > 0 && (
        <section className="card">
          <h2>{labels.tx.source}</h2>
          <ul>
            {figure.sourceTransactions.map((row) => (
              <li key={row.eventId}>
                <code className="figure-id">{row.eventId}</code>
                {' · '}
                {row.archivedSourceHref && (
                  <>
                    <Link
                      id={selectedSource?.eventId === row.eventId ? 'selected-source' : undefined}
                      aria-current={
                        selectedSource?.eventId === row.eventId ? 'location' : undefined
                      }
                      prefetch={false}
                      href={{
                        pathname,
                        query: { path, event: row.eventId },
                        hash: 'original-rows',
                      }}
                    >
                      {tr.savedSource}
                    </Link>
                    {' · '}
                  </>
                )}
                <Link
                  prefetch={false}
                  href={{ pathname: '/transactions', query: { eventId: row.eventId } }}
                >
                  {tr.currentEvent}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {event !== undefined && (
        <div id="original-rows">
          {selectedSource ? (
            <>
              <p>
                <a href="#selected-source">
                  {tr.sourceTransaction} <code className="figure-id">{selectedSource.eventId}</code>
                </a>
              </p>
              <OriginalRows row={selectedSource} lang={lang} />
              <p>
                <a
                  href={
                    `/report/saved/${id}/source-evidence?` +
                    new URLSearchParams({
                      eventId: selectedSource.eventId,
                      path: figure.path,
                      version: evidenceVersion,
                    })
                  }
                >
                  {tr.downloadSource}
                </a>
              </p>
              {figure.sourceTransactions.length > 1 && <p>{tr.downloadSourceScope}</p>}
              <p>
                SHA-256 <code className="figure-id">{selectedSource.sha256}</code>
              </p>
              <details>
                <summary>{tr.verifyOffline}</summary>
                <p>
                  <a href={`/report/saved/${id}/download?verify=1`}>
                    {tr.downloadVerificationReport}
                  </a>
                </p>
                <p>{tr.verifyOfflineFiles}</p>
                <pre className="verification-commands">
                  <code>
                    {[
                      'files="$HOME/Downloads"',
                      'csv="$files/original.csv"',
                      `evidence="$files/${sourceEvidenceFilename(id, selectedSource.eventId, figure.path, evidenceVersion)}"`,
                      `report="$files/${savedReportFilename(id)}"`,
                      `pnpm --filter @svdt/api --silent report check-evidence "$evidence" "$report" "$csv" ${id} ${selectedSource.sha256} ${evidenceDigest}${importerArgument}`,
                    ].join('\n')}
                  </code>
                </pre>
              </details>
            </>
          ) : (
            <p role="alert">{tr.sourceError}</p>
          )}
        </div>
      )}
      {figure.rules.length > 0 && (
        <section className="card">
          <h2>{tr.rules}</h2>
          <p>
            {tr.archivedRules}{' '}
            <code>
              {figure.rulePack.id}@{figure.rulePack.version}
            </code>
          </p>
          <ul>
            {figure.rules.map(({ id, citation }) => (
              <li key={id}>
                <code className="figure-id">{id}</code>{' '}
                {citation && (
                  <>
                    {citation.summary}{' '}
                    {citation.url ? <a href={citation.url}>{citation.source}</a> : citation.source}{' '}
                    {citation.reviewStatus === 'draft' && <small>({tr.draft})</small>}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
