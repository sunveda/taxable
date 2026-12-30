import { MatchedCorrections } from './matched-corrections';
import { TransferLeg, TransferFee } from '../transfer-evidence';
import { getRulePack, resolveTimeZone } from '@svdt/rule-packs';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { priceCopy } from '../../lib/price-snapshots';
import type { Metadata } from 'next';
import { getBackend } from '../../lib/backend';
import { correctionLinks } from '../../lib/correction-links';
import { getCalculation } from '../../lib/data';
import { dateTime } from '../../lib/format';
import { correctionReason, t } from '../../lib/i18n';
import { CorrectionForm } from '../correction-form';
import { validGroupKey } from './issue-groups';
import { decisions, type Decision, FixQueue, queueSelection, type QueueParams } from './queue';
import { canFilterFixes, indexTransferMatches, SourceLinks } from '../source-links';
import { YearSwitcher } from '../year-switcher';

export const metadata: Metadata = { title: 'Fix queue' };

// Keep links stable across later corrections and safe for arbitrary record IDs.
function correctionAnchor(id: string) {
  return 'correction-' + Buffer.from(id).toString('base64url');
}

export default async function Fixes({ searchParams }: { searchParams: Promise<QueueParams> }) {
  const params = await searchParams;
  const { eventId, issueYear } = params;
  if (
    issueYear !== undefined &&
    issueYear !== '' &&
    (typeof issueYear !== 'string' || !/^[0-9]{4}$/.test(issueYear) || issueYear === '0000')
  )
    notFound();
  // An ambiguous source link must never silently open another transaction's forms.
  if (eventId !== undefined && !canFilterFixes(eventId)) notFound();
  if (params.asset !== undefined && params.asset !== '' && !validGroupKey(params.asset)) notFound();
  if (params.wallet !== undefined && params.wallet !== '' && !validGroupKey(params.wallet))
    notFound();
  const { session, calc, error } = await getCalculation();
  const tr = t(session.lang);
  const backend = getBackend();
  const overrides = await backend.listOverrides(session.userId).catch(() => null);
  const status = new Map(calc?.overrides.map((o) => [o.overrideId, o]) ?? []);
  const matches = indexTransferMatches(calc?.transferMatches ?? []);
  const pair = eventId ? matches.bySource.get(eventId) : undefined;
  const ids = new Set(pair ? [pair.withdrawalId, pair.depositId, pair.transferId] : [eventId]);
  const issues = eventId
    ? calc?.issues.filter((issue) => issue.eventIds.some((id) => ids.has(id)))
    : calc?.issues;
  const { spamOnly, historyHref, decision, decisionHref } = queueSelection(params, eventId);
  const scoped =
    eventId && overrides ? overrides.filter((entry) => ids.has(entry.eventId)) : overrides;
  // Include same-event undo records even when history is newer than the calculation.
  // Only correctionLinks can confirm a successful undo and link the two records.
  const marks = new Map(
    (scoped ?? []).filter((o) => o.action.type === 'mark_spam').map((o) => [o.id, o.eventId]),
  );
  const counts = { all: marks.size, applied: 0, inactive: 0, unknown: 0 };
  const selected = new Map<string, string>();
  if (spamOnly) {
    for (const [id, source] of marks) {
      const outcome = status.get(id);
      const group: Decision =
        outcome?.eventId !== source
          ? 'unknown'
          : outcome.status === 'applied'
            ? 'applied'
            : 'inactive';
      counts[group]++;
      if (decision === 'all' || decision === group) selected.set(id, source);
    }
  }
  const history =
    spamOnly && scoped
      ? scoped.filter(
          (o) =>
            (o.action.type === 'mark_spam' && selected.has(o.id)) ||
            (o.action.type === 'revoke' && selected.get(o.action.overrideId) === o.eventId),
        )
      : scoped;
  const { originals, withdrawals } = correctionLinks(history ?? [], status);
  // History can contain a newer undo than the calculation. Only its own transaction counts.
  const revoked = new Set(
    (overrides ?? []).flatMap((o) =>
      o.action.type === 'revoke' && status.get(o.action.overrideId)?.eventId === o.eventId
        ? [o.action.overrideId]
        : [],
    ),
  );
  const tz = resolveTimeZone(getRulePack(session.jurisdiction), session.timeZone);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{tr.fixes.title}</h1>
          {!backend.readOnly && <p className="muted">{tr.fixes.intro}</p>}
        </div>
        <YearSwitcher session={session} />
      </div>
      {eventId && (
        <section className="card" style={{ overflowWrap: 'anywhere' }}>
          <h2>{pair ? tr.fixes.transferScope : tr.fixes.sourceScope}</h2>
          {pair ? (
            <dl className="transfer-evidence">
              <div>
                <dt>{tr.report.withdrawal}</dt>
                <dd>
                  <TransferLeg match={pair} leg="withdrawal" />
                </dd>
              </div>
              <div>
                <dt>{tr.report.deposit}</dt>
                <dd>
                  <TransferLeg match={pair} leg="deposit" />
                </dd>
              </div>
              <div>
                <dt>{tr.report.inferredFee}</dt>
                <dd>
                  <TransferFee match={pair} lang={session.lang} />
                </dd>
              </div>
            </dl>
          ) : (
            <SourceLinks id={eventId} />
          )}
          {pair && calc && !backend.readOnly && (
            <MatchedCorrections report={calc} pair={pair} lang={session.lang} />
          )}
          <p className="small muted">
            {calc ? tr.fixes.scopeHint(session.taxYear) : tr.fixes.sourceOnly}
          </p>
          <Link href="/fixes">{tr.fixes.wholeQueue}</Link>
        </section>
      )}
      <section className="card">
        {error || !calc || !issues ? (
          <div className="notice error">{error}</div>
        ) : (
          <FixQueue
            reportYear={session.taxYear}
            params={params}
            eventId={eventId}
            openingReport={
              backend.mode === 'api' && calc.provenance
                ? { issues: calc.issues, reportId: calc.provenance.reportId }
                : undefined
            }
            readOnly={backend.readOnly}
            issues={issues}
            transferMatches={calc.transferMatches}
            timeZone={calc.timeZone}
            currency={calc.reportingCurrency}
            lang={session.lang}
          />
        )}
        {issues?.some((issue) => issue.kind === 'missing_price') && getBackend().mode === 'api' && (
          <p>
            <Link href="/price-snapshots">{priceCopy(session.lang).title}</Link>
          </p>
        )}
      </section>

      <section className="card">
        <h2 id="corrections">{tr.fixes.resolved}</h2>
        {(spamOnly || marks.size > 0) && (
          <p>
            <Link prefetch={false} href={historyHref}>
              {spamOnly ? tr.fixes.showAllCorrections : tr.fixes.showSpam(marks.size)}
            </Link>
          </p>
        )}
        {spamOnly && history && (
          <>
            <p className="small muted">{tr.fixes.spamScope}</p>
            {(marks.size > 0 || decision !== 'all') && (
              <nav className="figure-sections" aria-label={tr.fixes.spamOutcomes}>
                <ul>
                  {decisions.map((key) => (
                    <li key={key}>
                      <Link
                        prefetch={false}
                        href={decisionHref(key)}
                        aria-current={decision === key ? 'page' : undefined}
                      >
                        {tr.fixes.decision[key]} ({counts[key]})
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
          </>
        )}
        {history === null ? (
          <p className="notice error">{tr.fixes.historyUnavailable}</p>
        ) : history.length === 0 ? (
          <p className="empty">
            {spamOnly
              ? decision === 'all'
                ? tr.fixes.noSpam
                : tr.fixes.noMatchingSpam
              : eventId
                ? tr.fixes.noSourceOverrides
                : tr.fixes.noOverrides}
          </p>
        ) : (
          <ol className="correction-history" role="list" aria-label={tr.fixes.resolved}>
            {[...history].reverse().map((o) => {
              const outcome = status.get(o.id);
              const s = outcome?.eventId === o.eventId ? outcome : undefined;
              const original = originals.get(o.id);
              const undos = withdrawals.get(o.id);
              const sourceMatch =
                s?.status === 'event_not_found' ? matches.bySource.get(o.eventId) : undefined;
              const statusKey = sourceMatch ? 'not_applicable' : s?.status;
              const label = statusKey
                ? (tr.fixes.status[statusKey] ?? statusKey)
                : tr.fixes.statusUnavailable;
              const canUndo =
                !backend.readOnly &&
                o.action.type !== 'revoke' &&
                (s?.status === 'applied' ||
                  (o.action.type === 'mark_spam' && s?.status === 'not_applicable')) &&
                !revoked.has(o.id);
              return (
                <li key={o.id} id={correctionAnchor(o.id)} tabIndex={-1}>
                  <div>
                    <div className="correction-meta">
                      <time className="small muted" dateTime={o.createdAt}>
                        {dateTime(o.createdAt, session.lang, tz)}
                      </time>
                      <span className={`badge ${s?.status === 'applied' ? 'good' : ''}`}>
                        {label}
                      </span>
                    </div>
                    <strong>{tr.fixes.action(o.action, calc?.reportingCurrency ?? '', tz)}</strong>
                    <div className="small muted">
                      {sourceMatch || (s && s.status !== 'event_not_found') ? (
                        <SourceLinks
                          id={o.eventId}
                          match={sourceMatch ?? matches.byTransfer.get(o.eventId)}
                        />
                      ) : (
                        <code>{o.eventId}</code>
                      )}
                    </div>
                    {sourceMatch && (
                      <div className="small">{tr.fixes.matchedSourceCorrection(o.eventId)}</div>
                    )}
                    {s?.status === 'not_applicable' && (
                      <div className="small">{correctionReason(session.lang, s.reason)}</div>
                    )}
                    {original && (
                      <div className="small">
                        <a href={'#' + correctionAnchor(original)}>{tr.fixes.originalCorrection}</a>
                      </div>
                    )}
                    {undos?.map((id, index) => (
                      <div key={id} className="small">
                        <a href={'#' + correctionAnchor(id)}>
                          {tr.report.withdrawalRecord}
                          {undos.length > 1 ? ' ' + (index + 1) : ''}
                        </a>
                      </div>
                    ))}
                    {o.note && (
                      <div className="correction-history-note">
                        <strong>{tr.fixes.note}</strong>
                        <div>{o.note}</div>
                      </div>
                    )}
                  </div>
                  {canUndo ? (
                    <CorrectionForm lang={session.lang} submitLabel={tr.fixes.undo} secondary>
                      <input type="hidden" name="eventId" value={o.eventId} />
                      <input type="hidden" name="type" value="revoke" />
                      <input type="hidden" name="overrideId" value={o.id} />
                    </CorrectionForm>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </>
  );
}
