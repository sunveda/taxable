import { saleCopy } from '../../../../preview-sale/copy';
import { SavedScope, TotalDetail, isContributor, completeContributorPage } from './total-detail';
import Link from 'next/link';
import { hasSchedule } from '../schedule-d-print/review';
import { scheduleCopy } from '../schedule-d-print/copy';
import { worksheetReturn } from '../worksheet-link';
import { comparisonReturn, correctionReturn } from '../../comparison-return';
import { selectFigure, selectFormTotal, selectRecordTotal } from '@svdt/tax-engine/figure-path';
import { OriginalRows } from '../../../../original-rows';
import { getBackend } from '../../../../../lib/backend';
import { describeValuation } from '../../../../../lib/describe-valuation';
import { snapshotIdPattern, type Calculation } from '../../../../../lib/api-types';
import { savedReportFilename, sourceEvidenceFilename } from '../download-filenames';
import { hash } from 'node:crypto';
import { canonicalJson, correctionSourceRows } from '@svdt/tax-engine/report-provenance';
import { sourceEvidenceDocument } from '../source-evidence/document';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { LotReductions } from '../../../lot-reductions';
import { AverageBasisEvidence } from '../../../average-basis';
import { Fragment } from 'react';
import { CorrectionIndex, historySelection } from './correction-index';
import { SourceCorrections } from './source-corrections';
import { BrokerSources } from './broker-sources';
import { FigureList, figurePageSize } from './figure-list';
import { copy as identificationCopy } from '../../../identify/copy';

// Render imported IDs as literal arguments in the copyable shell commands.
function shellArgument(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export default async function SavedFigures({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    path?: string;
    worksheet?: string | string[];
    section?: string;
    offset?: string;
    event?: string;
    comparison?: string | string[];
    outcome?: string | string[];
    compared?: string | string[];
    fromTotal?: string;
    listOffset?: string;
    correction?: string | string[];
    history?: string | string[];
    historyPage?: string | string[];
    historySource?: string | string[];
  }>;
}) {
  const { id } = await params;
  const {
    path,
    worksheet,
    section,
    offset = '0',
    event,
    comparison,
    outcome,
    compared,
    fromTotal,
    listOffset = '0',
    correction,
    history,
    historyPage,
    historySource,
  } = await searchParams;
  const { userId, lang, jurisdiction, taxYear } = await getSession();
  const backend = getBackend();
  const labels = t(lang);
  const tr = labels.report;
  const pathname = '/report/saved/' + id + '/figures';
  const header = (
    <>
      <h1>{tr.figures}</h1>
      <p>
        <Link prefetch={false} href="/report/saved">
          {tr.history}
        </Link>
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
  async function archivedRows(eventId: string) {
    const source = await backend.savedSource(userId, id, eventId).catch(() => null);
    return source?.eventId === eventId &&
      typeof source.sha256 === 'string' &&
      snapshotIdPattern.test(source.sha256)
      ? source
      : null;
  }
  if (path === undefined) {
    const selection = historySelection(history, historyPage, historySource);
    if (
      !selection ||
      typeof offset !== 'string' ||
      !/^(0|[1-9]\d{0,8})$/.test(offset) ||
      (section !== undefined && typeof section !== 'string') ||
      (correction !== undefined && typeof correction !== 'string')
    )
      return invalid;
    const report = await backend
      .downloadSavedCalculation(userId, id, true)
      .then((r) => r.json() as Promise<Calculation>)
      .catch(() => null);
    if (!report || report.provenance?.reportId !== id) return invalid;
    const correctionId = correction?.trim() ?? '';
    const sources = correctionId
      ? correctionSourceRows(report, correctionId)
      : (report.correctionSourceEventIds ?? []).map((sourceEventId) => ({
          sourceEventId,
          sourceRole: undefined,
        }));
    const correctionTarget =
      correctionId && report.correctionHistory?.find((entry) => entry.id === correctionId);
    const transfer =
      correctionTarget &&
      report.transferMatches?.find((match) => match.transferId === correctionTarget.eventId);
    const back = correctionTarget
      ? correctionReturn(outcome, report, correctionId, compared)
      : undefined;
    const missingLegs = transfer
      ? (
          [
            { role: 'withdrawal', id: transfer.withdrawalId },
            { role: 'deposit', id: transfer.depositId },
          ] as const
        ).filter((leg) => !sources.some((row) => row.sourceEventId === leg.id))
      : [];
    const selectedSource =
      typeof event === 'string' && sources.some((row) => row.sourceEventId === event)
        ? await archivedRows(event)
        : null;
    const evidenceDigest =
      selectedSource && correctionId
        ? hash('sha256', canonicalJson(sourceEvidenceDocument(id, selectedSource, undefined, '2')))
        : undefined;
    return (
      <>
        {header}
        {report.rulePack?.id === 'jp' && report.summary?.model === 'jp_miscellaneous_income' && (
          <p>
            <Link prefetch={false} href={'/report/saved/' + id + '/yen-print'}>
              {tr.yenPrint.title}
            </Link>
          </p>
        )}
        {report.rulePack?.id === 'us' &&
          report.summary?.model === 'us_capital_gains' &&
          !!report.summary.form8949?.length && (
            <p>
              <Link prefetch={false} href={'/report/saved/' + id + '/ledger-print'}>
                {tr.printLedger.title}
              </Link>
            </p>
          )}
        {hasSchedule(report) && (
          <p>
            <Link prefetch={false} href={'/report/saved/' + id + '/schedule-d-print'}>
              {scheduleCopy(lang).title}
            </Link>
          </p>
        )}
        <SavedScope
          lang={lang}
          jurisdiction={report.rulePack?.id}
          taxYear={report.taxYear}
          timeZone={report.timeZone}
        />
        <p>
          {tr.reportId} <code className="figure-id">{id}</code>
        </p>
        {!backend.readOnly &&
          report.rulePack?.id === 'us' &&
          !!report.specificIdentifications?.length && (
            <section className="card">
              <h2>{identificationCopy(lang).reuse}</h2>
              {jurisdiction === 'us' && taxYear === report.taxYear ? (
                <>
                  <Link prefetch={false} href={'/report/saved/' + id + '/preview?lots=saved'}>
                    {identificationCopy(lang).replay}
                  </Link>
                  {' · '}
                  <Link prefetch={false} href={{ pathname: '/preview-sale', query: { from: id } }}>
                    {saleCopy(lang).useSchedule}
                  </Link>
                </>
              ) : jurisdiction === 'us' && taxYear > report.taxYear ? (
                <Link prefetch={false} href={{ pathname: '/report/identify', query: { from: id } }}>
                  {identificationCopy(lang).carry} · {report.taxYear} → {taxYear}
                </Link>
              ) : (
                <p>{identificationCopy(lang).how}</p>
              )}
            </section>
          )}
        <CorrectionIndex
          report={report}
          lang={lang}
          pathname={pathname}
          section={section}
          offset={offset}
          selection={selection}
          correctionId={correctionId}
        />
        {(!!report.correctionSourceEventIds?.length || !!correctionId) && (
          <details
            id="correction-sources"
            className="report-download"
            open={event !== undefined || correction !== undefined}
          >
            <summary>{tr.correctionSources}</summary>
            <form action={pathname + '#correction-sources'} method="get">
              {section && <input type="hidden" name="section" value={section} />}
              <input type="hidden" name="offset" value={offset} />
              {selection.history && (
                <>
                  <input type="hidden" name="history" value={selection.history} />
                  <input type="hidden" name="historyPage" value={selection.historyPage} />
                  {selection.historySource && (
                    <input type="hidden" name="historySource" value={selection.historySource} />
                  )}
                </>
              )}
              <label>
                {tr.lookupCorrection}{' '}
                <input key={correctionId} name="correction" defaultValue={correctionId} />
              </label>{' '}
              <button type="submit">{tr.findCorrectionRows}</button>
            </form>
            {correctionId && (
              <p>
                <Link
                  prefetch={false}
                  href={{
                    pathname,
                    query: { section, offset, ...selection, correction: '' },
                    hash: 'correction-sources',
                  }}
                >
                  {tr.showCorrectionSources}
                </Link>
              </p>
            )}
            {sources.length === 0 && missingLegs.length === 0 && (
              <p role="status">{tr.noCorrectionRows}</p>
            )}
            <ul>
              {sources.map(({ sourceEventId: eventId, sourceRole }, index) => (
                <li key={eventId}>
                  {sourceRole && (
                    <>
                      <span id={`correction-source-role-${index}`}>
                        {tr.correctionSourceRole[sourceRole]}
                      </span>
                      {' · '}
                    </>
                  )}
                  <Link
                    prefetch={false}
                    href={{
                      pathname,
                      query: {
                        section,
                        offset,
                        ...selection,
                        ...(correctionId && { correction: correctionId }),
                        ...back?.query,
                        event: eventId,
                      },
                      hash: 'correction-rows',
                    }}
                    aria-current={selectedSource?.eventId === eventId ? 'location' : undefined}
                    aria-describedby={sourceRole ? `correction-source-role-${index}` : undefined}
                    aria-label={tr.savedSource + ' · ' + eventId}
                  >
                    <code className="figure-id">{eventId}</code>
                  </Link>
                  {' · '}
                  <a
                    aria-label={tr.downloadSource + ' · ' + eventId}
                    href={
                      `/report/saved/${id}/source-evidence?` +
                      new URLSearchParams({ eventId, version: '2' })
                    }
                    download
                  >
                    {tr.downloadSource}
                  </a>
                </li>
              ))}
              {missingLegs.map((leg) => (
                <li key={leg.id}>
                  {tr.correctionSourceRole[leg.role]} · {tr.missingLegRows}{' '}
                  <code className="figure-id">{leg.id}</code>
                </li>
              ))}
            </ul>
          </details>
        )}
        {correctionTarget && event === undefined && (
          <SourceCorrections
            report={report}
            pathname={pathname}
            back={back}
            query={{ section, offset, ...selection }}
            correctionId={correctionId}
            lang={lang}
          />
        )}
        {event !== undefined && (
          <div id="correction-rows">
            {selectedSource ? (
              <>
                <p>
                  {tr.sourceTransaction} <code className="figure-id">{selectedSource.eventId}</code>
                </p>
                <OriginalRows row={selectedSource} lang={lang} />
                <p>
                  SHA-256 <code className="figure-id">{selectedSource.sha256}</code>
                </p>
                <SourceCorrections
                  report={report}
                  sourceId={selectedSource.eventId}
                  pathname={pathname}
                  back={back}
                  query={{ section, offset, ...selection }}
                  correctionId={correctionId}
                  lang={lang}
                />
                {evidenceDigest && (
                  <details>
                    <summary>{tr.verifyOffline}</summary>
                    <p>{tr.verifyCorrectionSourceFiles}</p>
                    <p>
                      <a
                        href={
                          `/report/saved/${id}/source-evidence?` +
                          new URLSearchParams({ eventId: selectedSource.eventId, version: '2' })
                        }
                        download
                      >
                        {tr.downloadSource}
                      </a>
                      {' · '}
                      <a href={`/report/saved/${id}/download?verify=1`}>
                        {tr.downloadCorrectionReport}
                      </a>
                    </p>
                    <pre className="verification-commands">
                      <code>
                        {[
                          'files="$HOME/Downloads"',
                          'csv="$files/original.csv"',
                          `evidence="$files/${sourceEvidenceFilename(id, selectedSource.eventId, undefined, '2')}"`,
                          `report="$files/${savedReportFilename(id)}"`,
                          `pnpm --filter @svdt/api --silent report check-correction-source "$evidence" "$report" "$csv" ${id} ${shellArgument(correctionId)} ${evidenceDigest}`,
                        ].join('\n')}
                      </code>
                    </pre>
                  </details>
                )}
              </>
            ) : (
              <p role="alert">{tr.sourceError}</p>
            )}
          </div>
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
  // A direct link to a saved figure may have no originating list page.
  const originOffset =
    typeof listOffset === 'string' && /^(0|[1-9]\d{0,8})$/.test(listOffset) ? listOffset : '0';
  if (typeof path !== 'string' || path.length > 160) return invalid;
  const total = selectFormTotal(path);
  const record = selectRecordTotal(path);
  if (total || record) {
    if (typeof offset !== 'string' || !/^(0|[1-9]\d{0,9})$/.test(offset)) return invalid;
    const result = await backend.explainTotal(userId, id, path, offset).catch(() => null);
    if (
      !result ||
      (total
        ? result.kind !== 'form8949_total' || result.part !== (total.part === 'partI' ? 'I' : 'II')
        : result.kind !== record?.kind ||
          result.collection !== record.collection ||
          (result.kind === 'us_term_total' && result.bucket !== record.bucket)) ||
      result.reportId !== id ||
      result.path !== path ||
      !completeContributorPage(result, Number(offset))
    )
      return invalid;
    const back = comparisonReturn(comparison, id, path);
    const print = worksheetReturn(id, path, worksheet, result.jurisdiction);
    return (
      <>
        {header}
        {back && (
          <p>
            <a href={back.href}>{tr.backToChange}</a>
          </p>
        )}
        {print && (
          <p>
            <a href={print.href}>{tr.backToWorksheet}</a>
          </p>
        )}
        <TotalDetail
          origin={{ ...back?.query, ...print?.query }}
          result={result}
          listOffset={originOffset}
          field={total?.field ?? (record?.collection === 'disposals' ? record.field : 'value')}
          pathname={pathname}
          offset={Number(offset)}
          lang={lang}
        />
      </>
    );
  }
  const selected = selectFigure(path);
  if (!selected) return invalid;
  const figure = await backend.explainFigure(userId, id, path).catch(() => null);
  if (!figure || figure.reportId !== id || figure.path !== path) return invalid;
  const returnContext =
    typeof fromTotal === 'string' &&
    fromTotal.length <= 160 &&
    isContributor(fromTotal, selected) &&
    typeof offset === 'string' &&
    /^(0|[1-9]\d{0,9})$/.test(offset)
      ? { fromTotal, offset, listOffset: originOffset }
      : null;
  const back =
    fromTotal !== undefined && !returnContext
      ? undefined
      : comparisonReturn(comparison, id, returnContext?.fromTotal ?? path);
  const print =
    fromTotal !== undefined && !returnContext
      ? undefined
      : worksheetReturn(id, returnContext?.fromTotal ?? path, worksheet, figure.rulePack?.id);
  const sourceRef = figure.sourceTransactions.find((s) => s.eventId === event);
  const selectedSource = event && sourceRef?.archivedSourceHref ? await archivedRows(event) : null;
  // A native fragment navigation restores keyboard focus to the amount as well as scrolling to it.
  function returnHref(query: Record<string, string>, anchor: string) {
    return pathname + '?' + new URLSearchParams(query) + '#' + anchor;
  }
  const listPage = {
    section: selected.collection,
    offset: String(Math.floor(selected.index / figurePageSize) * figurePageSize),
  };
  const disposal = figure.disposal;
  const closingLot = selected.yearEnd ? figure.lotHistory.lots.at(-1) : undefined;
  const sourceById = new Map(figure.sourceTransactions.map((row) => [row.eventId, row]));
  const matchById = new Map(figure.transferMatches?.map((m) => [m.transferId, m]));
  const importerArgument =
    selectedSource?.importerId === undefined ? '' : ' ' + shellArgument(selectedSource.importerId);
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
        {back && (
          <>
            <a href={back.href}>{tr.backToChange}</a>
            {' · '}
          </>
        )}
        {print && (
          <>
            <a href={print.href}>{tr.backToWorksheet}</a>
            {' · '}
          </>
        )}
        {returnContext && (
          <>
            <a
              href={returnHref(
                {
                  path: returnContext.fromTotal,
                  offset: returnContext.offset,
                  listOffset: returnContext.listOffset,
                  ...back?.query,
                  ...print?.query,
                },
                'contributor-' + path,
              )}
            >
              {tr.backToTotal}
            </a>
            {' · '}
          </>
        )}
        <a href={returnHref(listPage, 'figure-' + path)}>{tr.backToFigures}</a> ·{' '}
        <code className="figure-id">{id}</code>
      </p>
      <section className="card">
        <SavedScope
          lang={lang}
          jurisdiction={figure.rulePack?.id}
          taxYear={figure.taxYear}
          timeZone={figure.timeZone}
        />
        <h2>
          {selected.yearEnd
            ? selected.field === 'quantity'
              ? tr.yearEndQuantity
              : tr.yearEndCostBasis
            : tr[selected.field]}
        </h2>
        <p className="num saved-value">
          <strong>
            {figure.value} {figure.unit}
          </strong>
        </p>
        <code className="figure-id">{path}</code>
        {figure.valuationInputs && figure.valuationInputs.length > 0 && (
          <section>
            <h3>{tr.priceSource}</h3>
            {selected.collection === 'summary/form8949' && <p>{tr.savedNetProceeds}</p>}
            <dl className="breakdown saved-amounts">
              {figure.valuationInputs.map(({ field, amount, source }) => (
                <Fragment key={field}>
                  <dt>{field === 'proceeds' ? tr.savedGrossProceeds : tr[field]}</dt>
                  <dd className="saved-value">
                    <strong>
                      {amount} {figure.reportingCurrency}
                    </strong>
                    <br />
                    {source
                      ? describeValuation(source, lang, figure.reportingCurrency)
                      : tr.savedSourceUnavailable}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        )}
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
            <dl className="breakdown saved-amounts">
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
          {closingLot && closingLot.id === figure.row.id && (
            <LotReductions
              lot={closingLot}
              currency={figure.reportingCurrency}
              lang={lang}
              expanded
              source={(eventId) => {
                const match = matchById.get(eventId);
                const ids = match ? [match.withdrawalId, match.depositId] : [eventId];
                return ids.map((id) => (
                  <div key={id}>
                    {sourceById.get(id)?.archivedSourceHref ? (
                      <Link
                        prefetch={false}
                        href={{
                          pathname,
                          query: {
                            path,
                            event: id,
                            ...returnContext,
                            ...back?.query,
                            ...print?.query,
                          },
                          hash: 'original-rows',
                        }}
                      >
                        {tr.savedSource} · {id}
                      </Link>
                    ) : (
                      <code>{id}</code>
                    )}
                  </div>
                ));
              }}
            />
          )}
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
                        query: {
                          path,
                          event: row.eventId,
                          ...returnContext,
                          ...back?.query,
                          ...print?.query,
                        },
                        hash: 'original-rows',
                      }}
                    >
                      {tr.savedSource}
                    </Link>
                    {' · '}
                  </>
                )}
                {row.correctionCount !== undefined &&
                  Number.isSafeInteger(row.correctionCount) &&
                  row.correctionCount > 0 && (
                    <>
                      <Link
                        prefetch={false}
                        href={{
                          pathname,
                          query: {
                            section: selected.collection,
                            offset: Math.floor(selected.index / figurePageSize) * figurePageSize,
                            history: 'all',
                            historySource: row.eventId,
                          },
                          hash: 'saved-corrections',
                        }}
                      >
                        {tr.savedCorrections} ({row.correctionCount})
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
