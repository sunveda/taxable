import 'server-only';
import { checkDemoSettings } from './public-demo';
import { localDate } from '@svdt/domain';
import { resolveTimeZone, rulePacks } from '@svdt/rule-packs';
import { cookies } from 'next/headers';
import type { Jurisdiction, Method } from './api-types';
import type { BasisCurrency } from './opening-balances';
import type { Lang } from './i18n';

/**
 * Who is using the app and with which settings. Placeholder until session auth exists
 * (ADR-0011 App API): the app acts as one configured user (`SVDT_USER_ID`, or the demo
 * user), and preferences live in cookies.
 */
export interface Session {
  userId: string;
  priceId: string | null;
  openingIds: Record<BasisCurrency, string | null>;
  lang: Lang;
  jurisdiction: Jurisdiction;
  taxYear: number;
  method: Method;
  /**
   * The taxpayer's IANA time zone, for rule packs that date events in the user's zone (US).
   * `null` means the rule pack's default (America/New_York for the US; Japan always uses
   * Asia/Tokyo).
   */
  timeZone: string | null;
}

/** True when the runtime knows `tz` as an IANA time zone. */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * The API user the app acts as. With a real API configured it must be set: the demo id
 * isn't a UUID, so every API call would fail with a 400.
 */
function configuredUserId(): string {
  checkDemoSettings();
  const id = process.env['SVDT_USER_ID'];
  if (id) return id;
  if (process.env['SVDT_API_URL'] && process.env['SVDT_API_KEY']) {
    throw new Error('SVDT_USER_ID must be set when SVDT_API_URL and SVDT_API_KEY are set.');
  }
  return 'demo';
}

export const METHODS: Record<Jurisdiction, readonly Method[]> = {
  jp: ['TOTAL_AVERAGE', 'MOVING_AVERAGE'],
  us: ['FIFO', 'HIFO', 'LIFO'],
};

/** Keep the current reporting year first and allow every year the rule pack can calculate. */
export function taxYears(j: Jurisdiction, timeZone?: string | null, now = new Date()): number[] {
  const pack = rulePacks[j];
  const { from, to } = pack.supportedYears;
  const { year } = localDate(now.toISOString(), resolveTimeZone(pack, timeZone));
  const current = Math.max(from, Math.min(to, year));
  const years: number[] = [];
  for (let y = current; y >= from; y--) years.push(y);
  for (let y = current + 1; y <= to; y++) years.push(y);
  return years;
}

export function openingCookie(userId: string, currency: BasisCurrency) {
  return 'svdt_opening_' + currency + '_' + encodeURIComponent(userId);
}

export function priceCookie(userId: string) {
  return 'svdt_prices_' + encodeURIComponent(userId);
}
export async function getSession(): Promise<Session> {
  const c = await cookies();
  const userId = configuredUserId();
  const lang: Lang = c.get('svdt_lang')?.value === 'en' ? 'en' : 'ja';
  // Japan is the first launch market.
  const jurisdiction: Jurisdiction = c.get('svdt_jurisdiction')?.value === 'us' ? 'us' : 'jp';
  const tz = c.get('svdt_tz')?.value;
  const timeZone = tz && isTimeZone(tz) ? tz : null;
  const years = taxYears(jurisdiction, timeZone);
  const year = Number(c.get('svdt_year')?.value);
  const method = c.get('svdt_method')?.value as Method | undefined;
  return {
    userId,
    priceId: c.get(priceCookie(userId))?.value ?? null,
    openingIds: {
      USD: c.get(openingCookie(userId, 'USD'))?.value ?? null,
      JPY: c.get(openingCookie(userId, 'JPY'))?.value ?? null,
    },
    timeZone,
    lang,
    jurisdiction,
    taxYear: years.includes(year) ? year : years[0]!,
    method: method && METHODS[jurisdiction].includes(method) ? method : METHODS[jurisdiction][0]!,
  };
}
