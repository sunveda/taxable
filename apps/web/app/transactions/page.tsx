import { getRulePack, resolveTimeZone } from '@svdt/rule-packs';
import { canFilterFixes } from '../source-links';
import { OriginalRows } from '../original-rows';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { validLedgerPeriod, ledgerEventKinds } from '@svdt/domain';
import { ApiError, type AssetAmount, type EventRow } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { asset, dateTime, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { validReceiptId } from '../../lib/receipt-id';
import { getSession } from '../../lib/session';

export const metadata: Metadata = { title: 'Transactions' };

const PAGE = 100;

export default async function Transactions({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  const tr = t(session.lang).tx;
  const params = await searchParams;
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const backend = getBackend();
  if (
    Array.isArray(params.importId) ||
    (params.importId !== undefined && !validReceiptId(params.importId, backend.mode === 'demo'))
  )
    notFound();
  const importId = params.importId?.toLowerCase();
  const eventId = params.eventId;
  if (
    Array.isArray(eventId) ||
    (eventId !== undefined && (!eventId.trim() || eventId.includes('\0')))
  )
    notFound();
  const cursor = first(params.cursor);
  const account = first(params.account);
  const wallet = first(params.wallet);
  if (Array.isArray(params.asset)) notFound();
  const assetId = params.asset?.trim();
  if (params.asset && (!assetId || assetId.includes('\0'))) notFound();
  const selectedKind = first(params.kind);
  const kind = ledgerEventKinds.find((value) => value === selectedKind);
  if (selectedKind && !kind) notFound();
  const { fromYear, throughYear, timeZone } = params;
  if (
    Array.isArray(fromYear) ||
    Array.isArray(throughYear) ||
    Array.isArray(timeZone) ||
    !validLedgerPeriod({ throughYear, timeZone }) ||
    (fromYear !== undefined &&
      (!throughYear || !validLedgerPeriod({ throughYear: fromYear, timeZone })))
  )
    notFound();
  const baseFilters = {
    ...(importId && { importId }),
    ...(account && { account }),
    ...(wallet && { wallet }),
    ...(assetId && { asset: assetId }),
    ...(kind && { kind }),
  };
  if (fromYear && throughYear && timeZone && fromYear > throughYear) {
    return (
      <>
        <h1>{tr.title}</h1>
        <p className="notice warn">{tr.reversedYears(fromYear, throughYear)}</p>
        <Link
          href={{
            pathname: '/transactions',
            query: {
              ...baseFilters,
              fromYear: throughYear,
              throughYear: fromYear,
              timeZone,
              ...(eventId && { eventId }),
            },
          }}
        >
          {tr.swapYears}
        </Link>
      </>
    );
  }
  const filters = {
    ...baseFilters,
    ...(fromYear && { fromYear }),
    ...(throughYear && timeZone && { throughYear, timeZone }),
  };
  const filtered = !!(importId || account || wallet || assetId || kind || throughYear);
  const downloadUrl = (format: 'json' | 'csv') =>
    '/transactions/export?' +
    new URLSearchParams({ format, ...filters, ...(eventId && { eventId }) });
  const listQuery = { ...filters, ...(cursor && { cursor }) };
  const page = await backend
    .listEvents(session.userId, {
      limit: PAGE,
      includeTotal: filtered && !eventId,
      ...filters,
      ...(eventId ? { eventId, includeSourceRows: true } : cursor ? { cursor } : {}),
    })
    .catch((error: unknown) => {
      if (
        (importId || assetId || throughYear) &&
        error instanceof ApiError &&
        error.code === 'unsupported_filter'
      )
        return 'unsupported' as const;
      // The events API also uses invalid_request for unrelated validation errors.
      if (
        cursor &&
        !eventId &&
        error instanceof ApiError &&
        error.status === 400 &&
        error.code === 'invalid_request' &&
        error.message === 'Bad cursor'
      )
        return null;
      throw error;
    });
  if (page === 'unsupported')
    return (
      <>
        <h1>{tr.title}</h1>
        <p className="notice warn">
          {fromYear
            ? tr.rangeUnavailable
            : importId
              ? tr.importUnavailable
              : throughYear
                ? tr.yearUnavailable
                : tr.assetUnavailable}
        </p>
        <Link href="/transactions">{tr.clearFilters}</Link>
      </>
    );
  const tz = timeZone ?? resolveTimeZone(getRulePack(session.jurisdiction), session.timeZone);
  const lastYear = throughYear ?? String(session.taxYear);
  const cutoff = { ...baseFilters, throughYear: lastYear, timeZone: tz };

  return (
    <>
      <div className="page-head">
        <h1>{tr.title}</h1>
        {(!eventId || (page?.data.length === 1 && page.data[0]?.id === eventId)) && (
          <nav
            className="row"
            aria-label={eventId ? tr.exportOne : filtered ? tr.exportMatching : tr.exportAll}
          >
            <a className="button secondary" href={downloadUrl('json')} download>
              {eventId ? tr.oneJson : filtered ? tr.matchingJson : tr.downloadJson}
            </a>
            <a className="button secondary" href={downloadUrl('csv')} download>
              {eventId ? tr.oneCsv : filtered ? tr.matchingCsv : tr.downloadCsv}
            </a>
            {!eventId && !filtered && (
              <span className="small">
                {session.lang === 'ja'
                  ? 'TurboTax 用の CSV を確認するには、取引元口座を選択してください。'
                  : 'Select a source account to preview a TurboTax activity CSV.'}
              </span>
            )}
            {!eventId &&
              account &&
              !Array.isArray(params.account) &&
              Object.keys(filters).length === 1 && (
                <Link
                  prefetch={false}
                  href={{ pathname: '/transactions/turbotax', query: { account } }}
                >
                  {session.lang === 'ja'
                    ? 'TurboTax 用の取引履歴を確認（全期間）'
                    : 'Preview TurboTax activity (all years)'}
                </Link>
              )}
            {!eventId && !filtered && (
              <a href="/schemas/ledger-export-v1.schema.json" download>
                {tr.schema}
              </a>
            )}
          </nav>
        )}
        {eventId ? (
          <Link href={{ pathname: '/transactions', query: listQuery }}>
            {filtered ? tr.backToResults : tr.all}
          </Link>
        ) : null}
      </div>
      {!eventId && (
        <form
          key={JSON.stringify(filters)}
          action="/transactions"
          method="get"
          className="card row"
        >
          {importId && <input type="hidden" name="importId" value={importId} />}
          {fromYear && <input type="hidden" name="fromYear" value={fromYear} />}
          {throughYear && (
            <>
              <input type="hidden" name="throughYear" value={throughYear} />
              <input type="hidden" name="timeZone" value={timeZone} />
            </>
          )}
          <label>
            {tr.sourceAccount}
            <input name="account" defaultValue={account} />
          </label>
          <label>
            {tr.wallet}
            <input name="wallet" defaultValue={wallet} />
          </label>
          <label>
            {tr.assetId}
            <input
              name="asset"
              defaultValue={assetId}
              placeholder={tr.assetExample}
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          <label>
            {tr.type}
            <select name="kind" defaultValue={kind ?? ''}>
              <option value="">{tr.allKinds}</option>
              {ledgerEventKinds.map((value) => (
                <option value={value} key={value}>
                  {value === 'trade' ? tr.trade : tr.kinds[value]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="button">
            {tr.filter}
          </button>
          {filtered && <Link href="/transactions">{tr.clearFilters}</Link>}
        </form>
      )}
      {importId && (
        <p className="notice" style={{ overflowWrap: 'anywhere' }}>
          {tr.currentImport} <code>{importId}</code> {tr.importChanges}
        </p>
      )}
      <div className="row small">
        {throughYear && (
          <strong>
            {fromYear ? tr.yearRange(fromYear, throughYear, tz) : tr.throughYear(throughYear, tz)}
          </strong>
        )}
        {!eventId && (
          <>
            {fromYear !== lastYear && (
              <Link
                prefetch={false}
                href={{ pathname: '/transactions', query: { ...cutoff, fromYear: lastYear } }}
              >
                {tr.yearOnly(lastYear, tz)}
              </Link>
            )}
            {(!throughYear || fromYear) && (
              <Link prefetch={false} href={{ pathname: '/transactions', query: cutoff }}>
                {tr.throughYear(lastYear, tz)}
              </Link>
            )}
            {throughYear && (
              <Link prefetch={false} href={{ pathname: '/transactions', query: baseFilters }}>
                {tr.showAllYears}
              </Link>
            )}
          </>
        )}
      </div>
      {!eventId && (
        <details className="import-guide" key={'years-' + JSON.stringify(filters)}>
          <summary>{tr.chooseYears}</summary>
          <form action="/transactions" method="get" className="row">
            {Object.entries(baseFilters).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <input type="hidden" name="timeZone" value={tz} />
            <label>
              {tr.startYear}
              <input
                type="number"
                name="fromYear"
                min="2009"
                max="2100"
                required
                defaultValue={fromYear ?? lastYear}
              />
            </label>
            <label>
              {tr.endYear}
              <input
                type="number"
                name="throughYear"
                min="2009"
                max="2100"
                required
                defaultValue={lastYear}
              />
            </label>
            <button type="submit" className="button secondary">
              {tr.applyYears}
            </button>
          </form>
          <p className="small">{tr.rangeHint(tz)}</p>
        </details>
      )}
      <section className="card">
        {!eventId && filtered && page?.total !== undefined && page.total > 0 && (
          <p className="muted small">{tr.matchCount(page.data.length, page.total)}</p>
        )}
        {!page ? (
          <p className="notice warn">{tr.invalidPage}</p>
        ) : page.data.length === 0 ? (
          <p className="empty">
            {eventId ? tr.missing : cursor ? tr.pageEmpty : filtered ? tr.noMatches : tr.empty}
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr.date}</th>
                  <th>{tr.sourceAccount}</th>
                  <th>{tr.wallet}</th>
                  <th>{tr.type}</th>
                  <th>{tr.detail}</th>
                  <th>{tr.source}</th>
                </tr>
              </thead>
              <tbody>
                {page.data.map((r) => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {dateTime(r.occurredAt, session.lang, tz)}
                    </td>
                    <td>
                      {!eventId && !account ? (
                        <Link
                          href={{
                            pathname: '/transactions',
                            query: { ...filters, account: r.accountName },
                          }}
                          prefetch={false}
                        >
                          {r.accountName}
                        </Link>
                      ) : (
                        r.accountName
                      )}
                    </td>
                    <td>
                      {r.event.kind === 'transfer'
                        ? r.event.fromAccountId + ' → ' + r.event.toAccountId
                        : r.event.accountId}
                    </td>
                    <td>
                      <span className="badge">{kindLabel(r, session.lang)}</span>
                    </td>
                    <td>{describe(r, session.lang)}</td>
                    <td>
                      {r.filename && <div>{r.filename}</div>}
                      {r.event.sourceRef && (
                        <div className="small">{sourceLabel(r.event.sourceRef, session.lang)}</div>
                      )}
                      {eventId ? (
                        <code>{r.id}</code>
                      ) : (
                        <Link
                          href={{
                            pathname: '/transactions',
                            query: { ...listQuery, eventId: r.id },
                          }}
                          prefetch={false}
                        >
                          <code>{r.id}</code>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!eventId && (cursor || page?.nextCursor) && (
          <nav className="row" aria-label={tr.pagination} style={{ marginTop: 16 }}>
            {cursor && (
              <Link
                href={{ pathname: '/transactions', query: filters }}
                className="button secondary"
              >
                {tr.firstPage}
              </Link>
            )}
            {page?.nextCursor && (
              <Link
                href={{ pathname: '/transactions', query: { ...filters, cursor: page.nextCursor } }}
                className="button secondary"
              >
                {tr.more}
              </Link>
            )}
          </nav>
        )}
      </section>
      {canFilterFixes(eventId) && page?.data.length === 1 && page.data[0]?.id === eventId && (
        <p className="row">
          <Link
            href={{ pathname: '/report', query: { eventId }, hash: 'transaction-lines' }}
            prefetch={false}
          >
            {tr.relatedLines(session.taxYear)}
          </Link>
          <Link href={{ pathname: '/fixes', query: { eventId } }} prefetch={false}>
            {tr.relatedFixes(session.taxYear)}
          </Link>
        </p>
      )}
      {eventId && page?.data[0] && <OriginalRows row={page.data[0]} lang={session.lang} />}
    </>
  );
}

function sourceLabel(ref: string, lang: Lang): string {
  const lines = /^lines? (\d+(?:,\s*\d+)*)$/.exec(ref);
  return lines ? t(lang).tx.sourceLines(lines[1]!.split(/,\s*/).join(', ')) : ref;
}

function kindLabel(r: EventRow, lang: Lang): string {
  const k = t(lang).tx.kinds;
  const e = r.event;
  if (e.kind === 'trade') {
    if (e.sent.asset.startsWith('fiat:')) return k.buy;
    if (e.received.asset.startsWith('fiat:')) return k.sell;
    return k.swap;
  }
  return k[e.kind];
}

const amt = (a: AssetAmount) => `${qty(a.quantity)} ${asset(a.asset)}`;

function describe(r: EventRow, lang: Lang): string {
  const tr = t(lang).tx;
  const e = r.event;
  const fee = 'fee' in e && e.fee && e.kind !== 'fee' ? ` (${tr.fee} ${amt(e.fee)})` : '';
  switch (e.kind) {
    case 'trade':
      return `${amt(e.sent)} → ${amt(e.received)}${fee}`;
    case 'transfer':
      return `${qty(e.quantity)} ${asset(e.asset)}: ${e.fromAccountId} → ${e.toAccountId}${fee}`;
    case 'income':
      return `+${amt(e.received)}`;
    case 'fee':
      return `−${amt(e.fee)}`;
    case 'external_deposit':
      return `+${amt(e.received)}`;
    case 'external_withdrawal':
      return `−${amt(e.sent)}`;
  }
}
