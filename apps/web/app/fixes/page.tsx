import { getRulePack, resolveTimeZone } from '@svdt/rule-packs';
import Link from 'next/link';
import { priceCopy } from '../../lib/price-snapshots';
import type { Metadata } from 'next';
import { getBackend } from '../../lib/backend';
import { getCalculation } from '../../lib/data';
import { dateTime } from '../../lib/format';
import { correctionReason, t } from '../../lib/i18n';
import { CorrectionForm } from '../correction-form';
import { FixQueue, type QueueParams } from './queue';
import { indexTransferMatches, SourceLinks } from '../source-links';
import { YearSwitcher } from '../year-switcher';

export const metadata: Metadata = { title: 'Fix queue' };

export default async function Fixes({ searchParams }: { searchParams: Promise<QueueParams> }) {
  const { session, calc, error } = await getCalculation();
  const tr = t(session.lang);
  const backend = getBackend();
  const overrides = await backend.listOverrides(session.userId).catch(() => null);
  const status = new Map(calc?.overrides.map((o) => [o.overrideId, o]) ?? []);
  const matches = indexTransferMatches(calc?.transferMatches ?? []);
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
      <section className="card">
        {error || !calc ? (
          <div className="notice error">{error}</div>
        ) : (
          <FixQueue
            params={await searchParams}
            readOnly={backend.readOnly}
            issues={calc.issues}
            transferMatches={calc.transferMatches}
            timeZone={calc.timeZone}
            currency={calc.reportingCurrency}
            lang={session.lang}
          />
        )}
        {calc?.issues.some((issue) => issue.kind === 'missing_price') &&
          getBackend().mode === 'api' && (
            <p>
              <Link href="/price-snapshots">{priceCopy(session.lang).title}</Link>
            </p>
          )}
      </section>

      <section className="card">
        <h2>{tr.fixes.resolved}</h2>
        {overrides === null ? (
          <p className="notice error">{tr.fixes.historyUnavailable}</p>
        ) : overrides.length === 0 ? (
          <p className="empty">{tr.fixes.noOverrides}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <tbody>
                {[...overrides].reverse().map((o) => {
                  const s = status.get(o.id);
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
                    <tr key={o.id}>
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
