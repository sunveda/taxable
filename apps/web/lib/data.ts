import 'server-only';
import { cache } from 'react';
import type { Calculation } from './api-types';
import { getBackend } from './backend';
import { calculateForSession } from './calculation-inputs';
import { getSession, type Session } from './session';

export function workspaceReportRequest(session: Session) {
  return {
    jurisdiction: session.jurisdiction,
    taxYear: session.taxYear,
    methods: { default: session.method },
    // Dates events (tax year, holding period) in the taxpayer's zone where the rule pack
    // uses one; the engine ignores it otherwise.
    ...(session.timeZone ? { timeZone: session.timeZone } : {}),
  };
}

export function reportForSession(session: Session, archiveReportId?: string) {
  return calculateForSession(getBackend(), session, {
    ...workspaceReportRequest(session),
    ...(archiveReportId && { archiveReportId }),
  });
}

/** One calculation per request, shared by the layout and the page. */
export const getCalculation = cache(
  async (): Promise<{ session: Session; calc: Calculation | null; error: string | null }> => {
    const session = await getSession();
    try {
      const calc = await reportForSession(session);
      return { session, calc, error: null };
    } catch (e) {
      return { session, calc: null, error: e instanceof Error ? e.message : String(e) };
    }
  },
);
