'use server';
import type { TransferCorrectionGuard } from '@svdt/tax-engine';
import { getRulePack, resolveTimeZone } from '@svdt/rule-packs';
import { importAccount, maxImportBytes } from '../lib/upload-limits';

import { csvImporters } from '@svdt/importers';
import { formatLocalDate, localDate, overrideNoteMaxLength, parseInstant } from '@svdt/domain';
import { redirect } from 'next/navigation';
import { editableTransfer } from '../lib/matched-corrections';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { ApiError, type ImportResult, type OverrideAction } from '../lib/api-types';
import { getBackend } from '../lib/backend';
import { getSession, isTimeZone, METHODS, taxYears } from '../lib/session';

/**
 * Server Functions. Each re-reads the session itself: they are reachable by direct POST,
 * so nothing from the form is trusted for identity. (Placeholder identity until session
 * auth exists; see lib/session.ts.)
 */

const YEAR = 60 * 60 * 24 * 365;
const GROUPED_DECIMAL = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;

export async function saveSettings(form: FormData): Promise<void> {
  const c = await cookies();
  const set = (name: string, value: string) =>
    c.set(name, value, { maxAge: YEAR, sameSite: 'lax', path: '/' });
  const lang = form.get('lang');
  if (lang === 'ja' || lang === 'en') set('svdt_lang', lang);
  const j = form.get('jurisdiction');
  if (j === 'jp' || j === 'us') {
    set('svdt_jurisdiction', j);
    const year = Number(form.get('taxYear'));
    if (taxYears(j).includes(year)) set('svdt_year', String(year));
    const method = String(form.get('method') ?? '');
    if ((METHODS[j] as readonly string[]).includes(method)) set('svdt_method', method);
    else c.delete('svdt_method');
  }
  // Only sent when the form shows the field (rule packs that use the user's zone).
  const tz = form.get('timeZone');
  if (typeof tz === 'string') {
    const zone = tz.trim();
    if (zone === '') c.delete('svdt_tz');
    else if (isTimeZone(zone)) set('svdt_tz', zone);
  }
  revalidatePath('/', 'layout');
}

export async function setLanguage(form: FormData): Promise<void> {
  const lang = form.get('lang');
  if (lang !== 'ja' && lang !== 'en') return;
  (await cookies()).set('svdt_lang', lang, { maxAge: YEAR, sameSite: 'lax', path: '/' });
  revalidatePath('/', 'layout');
}

export async function setTaxYear(form: FormData): Promise<void> {
  const session = await getSession();
  const year = Number(form.get('taxYear'));
  if (!taxYears(session.jurisdiction, session.timeZone).includes(year)) return;
  (await cookies()).set('svdt_year', String(year), { maxAge: YEAR, sameSite: 'lax', path: '/' });
  revalidatePath('/', 'layout');
}

export type ImportState =
  | { status: 'idle' }
  | {
      status: 'error';
      error:
        | 'readOnly'
        | 'noFile'
        | 'badAccount'
        | 'tooLarge'
        | 'unclosedQuote'
        | 'invalidQuote'
        | 'duplicateColumn'
        | 'ambiguousFormat'
        | 'unknownFormat'
        | 'generic';
      detail?: string;
      line?: number;
      account: string;
      importerId: string;
    }
  | { status: 'done'; account: string; result: ImportResult };

export async function importFile(_prev: ImportState, form: FormData): Promise<ImportState> {
  const session = await getSession();
  const backend = getBackend();
  if (backend.readOnly) return { status: 'error', error: 'readOnly', account: '', importerId: '' };
  const file = form.get('file');
  const account = String(form.get('account') ?? '').trim();
  const importerId = String(form.get('importerId') ?? '');
  const retry = {
    status: 'error' as const,
    account: importAccount.test(account) ? account : '',
    importerId: csvImporters.find((format) => format.id === importerId)?.id ?? '',
  };
  if (!(file instanceof File) || file.size === 0) return { ...retry, error: 'noFile' };
  if (!retry.account) return { ...retry, error: 'badAccount' };
  if (file.size > maxImportBytes) return { ...retry, error: 'tooLarge' };
  try {
    const result = await backend.importCsv(session.userId, {
      account,
      filename: file.name || null,
      ...(importerId ? { importerId } : {}),
      content: new Uint8Array(await file.arrayBuffer()),
    });
    revalidatePath('/', 'layout');
    return { status: 'done', account, result };
  } catch (e) {
    if (
      e instanceof ApiError &&
      (e.code === 'unclosed_csv_quote' ||
        e.code === 'invalid_csv_quote' ||
        e.code === 'duplicate_csv_column')
    ) {
      return {
        ...retry,
        error:
          e.code === 'duplicate_csv_column'
            ? 'duplicateColumn'
            : e.code === 'invalid_csv_quote'
              ? 'invalidQuote'
              : 'unclosedQuote',
        ...(e.column ? { detail: e.column } : {}),
        ...(e.line !== undefined ? { line: e.line } : {}),
      };
    }
    if (e instanceof ApiError && e.code === 'ambiguous_format') {
      const names = csvImporters
        .filter((format) => e.matchingImporterIds?.includes(format.id))
        .map((format) => format.name);
      return { ...retry, error: 'ambiguousFormat', detail: names.join(' / ') };
    }
    if (e instanceof ApiError && e.code === 'unknown_format') {
      return { ...retry, error: 'unknownFormat' };
    }
    if (e instanceof ApiError && e.status === 413) return { ...retry, error: 'tooLarge' };
    return { ...retry, error: 'generic', detail: e instanceof Error ? e.message : '' };
  }
}

/** Applies a suggested resolution or a correction typed in the fix queue. */
type CorrectionError =
  | 'readOnly'
  | 'invalidCorrection'
  | 'invalidAmount'
  | 'currencyChanged'
  | 'spamConflict'
  | 'wrongCurrency'
  | 'invalidNote'
  | 'targetUnavailable'
  | 'acquiredAfterReceipt'
  | 'matchChanged'
  | 'matchUnavailable'
  | 'receiptUnavailable';

export async function addOverride(
  _previous: CorrectionError | null,
  form: FormData,
): Promise<CorrectionError | null> {
  const session = await getSession();
  const backend = getBackend();
  if (backend.readOnly) return 'readOnly';
  const eventId = String(form.get('eventId') ?? '');
  const action = parseAction(form);
  if (!eventId || !action) return 'invalidCorrection';
  if (action === 'invalidAmount') return action;
  if (
    action.type === 'set_unit_price' ||
    action.type === 'set_cost_basis' ||
    (action.type === 'classify_withdrawal' && action.proceeds !== undefined)
  ) {
    // Never reinterpret a form left open while the report changed in another tab.
    const currency = getRulePack(session.jurisdiction).reportingCurrency;
    if (
      form.get('reportCurrency') !== currency ||
      (form.has('currency') && form.get('currency') !== currency)
    )
      return 'currencyChanged';
    const field =
      action.type === 'set_unit_price'
        ? 'unitPrice'
        : action.type === 'set_cost_basis'
          ? 'costBasis'
          : 'proceeds';
    const raw = String(form.get(field));
    if (currency === 'USD' ? /[¥￥]/u.test(raw) : raw.includes('$')) return 'wrongCurrency';
    action.currency = currency;
  }
  const rawNote = form.get('note');
  if (rawNote !== null && typeof rawNote !== 'string') return 'invalidNote';
  const note = rawNote?.replace(/\r\n?/g, '\n').trim();
  if (note && note.length > overrideNoteMaxLength) return 'invalidNote';
  if (action.type === 'set_cost_basis') {
    const day = form.get('acquiredAt');
    if (day !== null && typeof day !== 'string') return 'invalidCorrection';
    if (day) {
      // Use the original event in this ledger. A form may be stale or carry a different receipt.
      const page = await backend
        .listEvents(session.userId, { eventId, limit: 1 })
        .catch(() => null);
      if (!page) return 'receiptUnavailable';
      const row = page.data[0];
      if (
        page.nextCursor ||
        page.data.length !== 1 ||
        row?.id !== eventId ||
        row.event.id !== eventId ||
        row.event.kind !== 'external_deposit'
      )
        return 'targetUnavailable';
      let receipt: number;
      try {
        receipt = parseInstant(row.event.timestamp);
      } catch {
        return 'targetUnavailable';
      }
      const zone = resolveTimeZone(getRulePack(session.jurisdiction), session.timeZone);
      const acquiredAt = acquisitionInstant(day, session.jurisdiction, zone, receipt);
      if (!acquiredAt) return 'invalidCorrection';
      if (parseInstant(acquiredAt) > receipt) return 'acquiredAfterReceipt';
      action.acquiredAt = acquiredAt;
    }
  }
  const matched = form.has('matchedTransfer') || form.has('matchedReport');
  let match: TransferCorrectionGuard | undefined;
  if (matched) {
    // A later import or correction may have paired either leg with a different movement.
    if (form.get('reportCurrency') !== getRulePack(session.jurisdiction).reportingCurrency)
      return 'currencyChanged';
    const { reportForSession } = await import('../lib/data');
    const current = await reportForSession(session).catch(() => null);
    if (!current) return 'matchUnavailable';
    const pair = current.transferMatches.find((m) => m.transferId === form.get('matchedTransfer'));
    if (
      !pair ||
      !editableTransfer(current, pair) ||
      current.provenance.reportId !== form.get('matchedReport') ||
      current.reportingCurrency !== form.get('reportCurrency') ||
      !(
        (action.type === 'set_cost_basis' && eventId === pair.depositId) ||
        (action.type === 'classify_withdrawal' &&
          action.as === 'spent' &&
          eventId === pair.withdrawalId)
      )
    )
      return 'matchChanged';
    const { inputs } = current.provenance;
    const currency = current.reportingCurrency;
    if (!inputs?.ledger || !inputs.overrides || (currency !== 'USD' && currency !== 'JPY'))
      return 'matchUnavailable';
    match = {
      transferId: pair.transferId,
      currency,
      ledger: inputs.ledger,
      overrides: inputs.overrides,
    };
  }
  try {
    await backend.addOverride(session.userId, {
      eventId,
      action,
      ...(note && { note }),
      ...(match && { match }),
    });
  } catch (error) {
    if (
      action.type === 'mark_spam' &&
      error instanceof ApiError &&
      error.status === 422 &&
      error.code === 'spam_conflict'
    )
      return 'spamConflict';
    if (match && error instanceof ApiError) {
      if (error.status === 409 && error.code === 'match_changed') return 'matchChanged';
      if (error.status === 404 || error.status === 405) return 'matchUnavailable';
    }
    if (error instanceof ApiError && error.status === 422 && error.code === 'unknown_event')
      return 'targetUnavailable';
    throw error;
  }
  revalidatePath('/', 'layout');
  // The original scope may have been the other leg, which now has a separate history.
  if (matched) redirect('/fixes?' + new URLSearchParams({ eventId }));
  return null;
}

function acquisitionInstant(
  day: string,
  jurisdiction: 'jp' | 'us',
  zone: string,
  receivedMs: number,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const midnight = day + 'T00:00:00Z';
  const midnightMs = Date.parse(midnight);
  if (!Number.isFinite(midnightMs) || !new Date(midnightMs).toISOString().startsWith(day + 'T'))
    return null;

  const onSelectedDay = (instant: string) => formatLocalDate(localDate(instant, zone)) === day;
  // Keep the existing anchor when it falls on this day. Noon UTC is already tomorrow in UTC+12 to +14.
  const anchor = day + (jurisdiction === 'jp' ? 'T00:00:00+09:00' : 'T12:00:00Z');
  const instant = [anchor, midnight].find(onSelectedDay);
  if (!instant || receivedMs < Date.parse(instant)) {
    const receipt = new Date(receivedMs).toISOString();
    if (onSelectedDay(receipt)) return receipt;
  }
  return instant ?? null;
}

// Keep decimal digits as entered. A blank optional amount differs from an invalid one.
function correctionAmount(value: FormDataEntryValue | null): string | null | undefined {
  if (value === null) return undefined;
  if (typeof value !== 'string') return null;
  const input = value.trim();
  if (!input) return undefined;
  const amount = input.replace(/^[$¥￥]\s*|\s*[$¥￥]$/u, '');
  const grouped = amount.includes(',') ? amount : amount.replace(/[ \u00a0\u202f]/g, ',');
  return GROUPED_DECIMAL.test(grouped) ? grouped.replaceAll(',', '') : null;
}

function parseAction(form: FormData): OverrideAction | 'invalidAmount' | null {
  const type = form.get('type');
  switch (type) {
    case 'mark_spam': {
      const [accountId, asset, quantity, receivedAt, confirmed] = [
        'accountId',
        'asset',
        'quantity',
        'receivedAt',
        'confirmed',
      ].map((name) => (form.getAll(name).length === 1 ? form.get(name) : null));
      if (
        confirmed !== 'spam' ||
        typeof accountId !== 'string' ||
        !accountId ||
        typeof asset !== 'string' ||
        !asset ||
        typeof quantity !== 'string' ||
        !quantity ||
        typeof receivedAt !== 'string' ||
        !receivedAt
      )
        return null;
      return { type, accountId, asset, quantity, receivedAt };
    }
    case 'set_unit_price': {
      const asset = String(form.get('asset') ?? '');
      const unitPrice = correctionAmount(form.get('unitPrice'));
      if (!unitPrice) return 'invalidAmount';
      return asset ? { type, asset, unitPrice } : null;
    }
    case 'set_cost_basis': {
      const costBasis = correctionAmount(form.get('costBasis'));
      if (!costBasis) return 'invalidAmount';
      return { type, costBasis };
    }
    case 'classify_withdrawal': {
      const as = form.get('as');
      if (as !== 'own_wallet' && as !== 'spent') return null;
      const proceeds = correctionAmount(form.get('proceeds'));
      if (proceeds === null) return 'invalidAmount';
      if (proceeds !== undefined && as !== 'spent') return null;
      return { type, as, ...(proceeds ? { proceeds } : {}) };
    }
    case 'revoke': {
      const overrideId = String(form.get('overrideId') ?? '');
      return overrideId ? { type, overrideId } : null;
    }
    default:
      return null;
  }
}
