import { TotalDetail } from './total-detail';
import Link from 'next/link';
import { selectFigure, selectFormTotal, selectRecordTotal } from '@svdt/tax-engine/figure-path';
import { OriginalRows } from '../../../../original-rows';
import { getBackend } from '../../../../../lib/backend';
import {
  snapshotIdPattern,
  type ArchivedSourceRows,
  type Calculation,
} from '../../../../../lib/api-types';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { AverageBasisEvidence } from '../../../average-basis';
import { Fragment } from 'react';
import { FigureList, figurePageSize } from './figure-list';

export default async function SavedFigures({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    path?: string;
    section?: string;
    offset?: string;
    event?: string;
    fromTotal?: string;
    listOffset?: string;
  }>;
}) {
  const { id } = await params;
  const { path, section, offset = '0', event, fromTotal, listOffset = '0' } = await searchParams;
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
  const total = typeof path === 'string' ? selectFormTotal(path) : null;
  const record = typeof path === 'string' ? selectRecordTotal(path) : null;
  if (total || record) {
    if (typeof offset !== 'string' || !/^(0|[1-9]\d{0,9})$/.test(offset)) return invalid;
    const result = await backend.explainTotal(userId, id, path, offset).catch(() => null);
    if (
      !result ||
      (total
        ? result.kind !== 'form8949_total'
        : result.kind !== record?.kind || result.collection !== record.collection) ||
      result.reportId !== id ||
      result.path !== path
    )
      return invalid;
    return (
      <>
        {header}
        <TotalDetail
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
  const selected = typeof path === 'string' && path.length <= 160 ? selectFigure(path) : null;
  if (!selected) return invalid;
  const figure = await backend.explainFigure(userId, id, path).catch(() => null);
  if (!figure || figure.reportId !== id || figure.path !== path) return invalid;
  const returnContext =
    typeof fromTotal === 'string' &&
    (selectFormTotal(fromTotal) || selectRecordTotal(fromTotal)) &&
    typeof offset === 'string' &&
    /^(0|[1-9]\d{0,9})$/.test(offset)
      ? { fromTotal, offset, listOffset: originOffset }
      : null;
  const sourceRef = figure.sourceTransactions.find((s) => s.eventId === event);
  let source: ArchivedSourceRows | null = null;
  if (event && sourceRef?.archivedSourceHref)
    source = await backend.savedSource(userId, id, event).catch(() => null);
  // A native fragment navigation restores keyboard focus to the amount as well as scrolling to it.
  function returnHref(query: Record<string, string>, anchor: string) {
    return pathname + '?' + new URLSearchParams(query) + '#' + anchor;
  }
  const listPage = {
    section: selected.collection,
    offset: String(Math.floor(selected.index / figurePageSize) * figurePageSize),
  };
  const disposal = figure.disposal;
  return (
    <>
      {header}
      <p>
        {returnContext && (
          <>
            <a
              href={returnHref(
                {
                  path: returnContext.fromTotal,
                  offset: returnContext.offset,
                  listOffset: returnContext.listOffset,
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
                <code>{row.eventId}</code>
                {' · '}
                {row.archivedSourceHref && (
                  <>
                    <Link
                      prefetch={false}
                      href={{
                        pathname,
                        query: { path, event: row.eventId, ...returnContext },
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
          {source && source.eventId === event ? (
            <>
              <OriginalRows row={source} lang={lang} />
              <p>
                SHA-256 <code className="figure-id">{source.sha256}</code>
              </p>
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
