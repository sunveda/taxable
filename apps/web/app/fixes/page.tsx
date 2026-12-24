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
import { validAssetKey } from './issue-assets';
import { FixQueue, type QueueParams } from './queue';
import { canFilterFixes, indexTransferMatches, SourceLinks } from '../source-links';
import { YearSwitcher } from '../year-switcher';

export const metadata: Metadata = { title: 'Fix queue' };

// Keep links stable across later corrections and safe for arbitrary record IDs.
function correctionAnchor(id: string) {
  return 'correction-' + Buffer.from(id).toString('base64url');
}

export default async function Fixes({ searchParams }: { searchParams: Promise<QueueParams> }) {
  const params = await searchParams;
  const { eventId } = params;
  // An ambiguous source link must never silently open another transaction's forms.
  if (eventId !== undefined && !canFilterFixes(eventId)) notFound();
  if (params.asset !== undefined && params.asset !== '' && !validAssetKey(params.asset)) notFound();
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
  const history =
    eventId && overrides ? overrides.filter((entry) => ids.has(entry.eventId)) : overrides;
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
            params={params}
            eventId={eventId}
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
        <h2>{tr.fixes.resolved}</h2>
        {history === null ? (
          <p className="notice error">{tr.fixes.historyUnavailable}</p>
        ) : history.length === 0 ? (
          <p className="empty">{eventId ? tr.fixes.noSourceOverrides : tr.fixes.noOverrides}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {[...history].reverse().map((o) => {
                  const outcome = status.get(o.id);
                  const s = outcome?.eventId === o.eventId ? outcome : undefined;
                  const original = originals.get(o.id);
                  const undos = withdrawals.get(o.id);
                  const sourceMatch =
                    s?.status === 'event_not_found' ? matches.bySource.get(o.eventId) : undefined;
                  const statusKey = sourceMatch ? 'not_applicable' : s?.status;
                  const label = statusKey ? (tr.fixes.status[statusKey] ?? statusKey) : '—';
                  const canUndo =
                    !backend.readOnly &&
                    o.action.type !== 'revoke' &&
                    s?.status === 'applied' &&
                    !revoked.has(o.id);
                  return (
                    <tr key={o.id} id={correctionAnchor(o.id)} tabIndex={-1}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {dateTime(o.createdAt, session.lang, tz)}
                      </td>
                      <td>
                        {tr.fixes.action(o.action, calc?.reportingCurrency ?? '', tz)}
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
                        {original && (
                          <div className="small">
                            <a href={'#' + correctionAnchor(original)}>
                              {tr.fixes.originalCorrection}
                            </a>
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
                      </td>
                      <td>
                        <span className={`badge ${s?.status === 'applied' ? 'good' : ''}`}>
                          {label}
                        </span>
                        {sourceMatch && (
                          <div className="small">{tr.fixes.matchedSourceCorrection(o.eventId)}</div>
                        )}
                        {s?.status === 'not_applicable' && (
                          <div className="small">{correctionReason(session.lang, s.reason)}</div>
                        )}
                      </td>
                      <td className="num">
                        {canUndo ? (
                          <CorrectionForm lang={session.lang} submitLabel={tr.fixes.undo} secondary>
                            <input type="hidden" name="eventId" value={o.eventId} />
                            <input type="hidden" name="type" value="revoke" />
                            <input type="hidden" name="overrideId" value={o.id} />
                          </CorrectionForm>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
