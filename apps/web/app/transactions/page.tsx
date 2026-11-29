import { contractAssetId, isFiat, type IncomeType } from '@svdt/domain';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { AssetAmount, EventRow } from '../../lib/api-types';
import { getBackend } from '../../lib/backend';
import { getCalculation } from '../../lib/data';
import { asset, dateTime, qty } from '../../lib/format';
import { t, type Lang } from '../../lib/i18n';
import { addOverride } from '../actions';
import { SubmitButton } from '../submit-button';
import { DepositIncomeForm } from '../deposit-income-form';

export const metadata: Metadata = { title: 'Transactions' };

const PAGE = 100;

export default async function Transactions({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; eventId?: string | string[] }>;
}) {
  const { session, calc } = await getCalculation();
  const tr = t(session.lang).tx;
  const params = await searchParams;
  const eventId = Array.isArray(params.eventId) ? params.eventId[0] : params.eventId;
  const cursor = params.cursor;
  const page = await getBackend().listEvents(session.userId, {
    limit: PAGE,
    ...(eventId ? { eventId } : cursor ? { cursor } : {}),
  });
  const incomeByEvent = new Map<string, IncomeType>();
  const tokenExcluded = new Set(calc?.tokenExcludedEventIds ?? []);
  const includedByEvent = new Map<string, string>();
  const spamByEvent = new Map<string, string>();
  for (const correction of calc?.overrides ?? []) {
    if (correction.includedByException)
      includedByEvent.set(correction.eventId, correction.overrideId);
    if (correction.excludedAsSpam) spamByEvent.set(correction.eventId, correction.overrideId);
    if (correction.appliedIncomeType)
      incomeByEvent.set(correction.eventId, correction.appliedIncomeType);
  }
  const tz = session.jurisdiction === 'jp' ? 'Asia/Tokyo' : 'America/New_York';

  return (
    <>
      <div className="page-head">
        <h1>{tr.title}</h1>
        {eventId ? <Link href="/transactions">{tr.all}</Link> : null}
      </div>
      <section className="card">
        {page.data.length === 0 ? (
          <p className="empty">{eventId ? tr.missing : tr.empty}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{tr.date}</th>
                  <th>{tr.account}</th>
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
                    <td>{r.accountName}</td>
                    <td>
                      <span className="badge">{kindLabel(r, session.lang)}</span>
                    </td>
                    <td>
                      {describe(r, session.lang)}
                      {r.event.kind === 'external_deposit' && r.event.bitcoinCoinbase && (
                        <div className="small">{t(session.lang).importPage.blockReward}</div>
                      )}
                      {r.event.kind === 'external_deposit' &&
                        !isFiat(r.event.received.asset) &&
                        !spamByEvent.has(r.id) &&
                        !tokenExcluded.has(r.id) && (
                          <DepositIncomeForm
                            eventId={r.id}
                            lang={session.lang}
                            current={incomeByEvent.get(r.id)}
                          />
                        )}
                      {(r.event.kind === 'external_deposit' || r.event.kind === 'income') &&
                        !isFiat(r.event.received.asset) &&
                        calc && (
                          <SpamReceipt
                            eventId={r.id}
                            assetId={r.event.received.asset}
                            overrideId={spamByEvent.get(r.id) ?? includedByEvent.get(r.id)}
                            included={includedByEvent.has(r.id)}
                            tokenExcluded={tokenExcluded.has(r.id)}
                            lang={session.lang}
                          />
                        )}
                      {(r.event.kind === 'external_deposit' || r.event.kind === 'income') &&
                        contractAssetId(r.event.received.asset) && (
                          <Link
                            href={`/settings?token=${encodeURIComponent(r.event.received.asset)}#receipt-token-rules`}
                          >
                            {t(session.lang).fixes.editTokenRule}
                          </Link>
                        )}
                    </td>
                    <td>
                      {r.filename && <div>{r.filename}</div>}
                      {r.event.sourceRef && (
                        <div className="small">{sourceLabel(r.event.sourceRef, session.lang)}</div>
                      )}
                      <code>{r.id}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!eventId && page.nextCursor ? (
          <p style={{ marginTop: 16 }}>
            <Link
              href={`/transactions?cursor=${encodeURIComponent(page.nextCursor)}`}
              className="button secondary"
            >
              {tr.more}
            </Link>
          </p>
        ) : null}
      </section>
    </>
  );
}

function SpamReceipt({
  eventId,
  overrideId,
  included,
  tokenExcluded,
  lang,
  assetId,
}: {
  eventId: string;
  assetId: string;
  overrideId: string | undefined;
  tokenExcluded: boolean;
  included: boolean;
  lang: Lang;
}) {
  const tr = t(lang).fixes;
  if (tokenExcluded)
    return (
      <form action={addOverride}>
        <span className="badge warn">{tr.automaticallyExcluded}</span>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="type" value="include_token_receipt" />
        <input type="hidden" name="asset" value={assetId} />
        <SubmitButton secondary>{tr.includeReceipt}</SubmitButton>
      </form>
    );
  if (overrideId)
    return (
      <form action={addOverride}>
        <span className={included ? 'badge' : 'badge warn'}>
          {included
            ? tr.includedReceipt
            : tr.action({ type: 'exclude_spam_receipt', asset: assetId }, '')}
        </span>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="type" value="revoke" />
        <input type="hidden" name="overrideId" value={overrideId} />
        <SubmitButton secondary>{included ? tr.undo : tr.restoreReceipt}</SubmitButton>
      </form>
    );
  return (
    <details className="manual">
      <summary>{tr.markSpam}</summary>
      <p className="small">{tr.spamEffect}</p>
      <form action={addOverride}>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="type" value="exclude_spam_receipt" />
        <input type="hidden" name="asset" value={assetId} />
        <SubmitButton secondary>{tr.excludeReceipt}</SubmitButton>
      </form>
    </details>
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
