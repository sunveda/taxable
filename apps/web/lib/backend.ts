import 'server-only';
import type { ReceiptTokenRules } from '@svdt/domain';
import {
  ApiError,
  type Calculation,
  type CalculateRequest,
  type EventPage,
  type ImportResult,
  type ImportConflictPage,
  type ImportSummary,
  type ImportWarningPage,
  type OverrideAction,
  type OverrideRow,
  type TokenRuleDecision,
} from './api-types';
import { demoBackend } from './demo-backend';

/**
 * Everything the web app needs from the backend, shaped exactly like the API (ADR-0011:
 * the web app is an API client). Two implementations:
 * - `SVDT_API_URL` + `SVDT_API_KEY` set: the real API over HTTP.
 * - neither set: an in-memory placeholder that runs the same importers and engine, seeded
 *   with sample data, so the UI works before the API is deployed.
 * Only one of the two set is a configuration error, not a reason to fall back to the demo:
 * the site would show sample data and drop imports while looking live.
 */
export interface Backend {
  readonly mode: 'api' | 'demo';
  importCsv(
    userId: string,
    input: { account: string; filename: string | null; importerId?: string; content: Uint8Array },
  ): Promise<ImportResult>;
  getImportWarnings(
    userId: string,
    importId: string,
    offset: number,
    limit: number,
  ): Promise<ImportWarningPage>;
  getImportConflicts(
    userId: string,
    importId: string,
    offset: number,
    limit: number,
  ): Promise<ImportConflictPage>;
  listImports(userId: string): Promise<ImportSummary[]>;
  listEvents(
    userId: string,
    opts: { limit: number; cursor?: string; eventId?: string },
  ): Promise<EventPage>;
  listReceiptTokenDecisions(userId: string): Promise<TokenRuleDecision[]>;
  setReceiptTokenRule(
    userId: string,
    asset: string,
    rule: ReceiptTokenRules[string] | null,
  ): Promise<ReceiptTokenRules>;
  listOverrides(userId: string): Promise<OverrideRow[]>;
  addOverride(
    userId: string,
    input: { eventId: string; action: OverrideAction; note?: string },
  ): Promise<OverrideRow>;
  calculate(userId: string, req: CalculateRequest): Promise<Calculation>;
}

export function getBackend(): Backend {
  const url = process.env['SVDT_API_URL'];
  const key = process.env['SVDT_API_KEY'];
  if (url && key) return httpBackend(url.replace(/\/$/, ''), key);
  if (url || key) {
    throw new Error(
      'Set both SVDT_API_URL and SVDT_API_KEY to use the API, or neither for the demo.',
    );
  }
  return demoBackend;
}

function httpBackend(base: string, key: string): Backend {
  const call = async <T>(
    method: string,
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array; type: string },
  ): Promise<T> => {
    const headers: Record<string, string> = { authorization: `Bearer ${key}` };
    let payload: BodyInit | undefined;
    if (body && 'json' in body) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body.json);
    } else if (body) {
      headers['content-type'] = body.type;
      payload = body.bytes as unknown as BodyInit;
    }
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(payload !== undefined ? { body: payload } : {}),
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; line?: number };
      } | null;
      throw new ApiError(
        res.status,
        err?.error?.code ?? 'http_error',
        err?.error?.message ?? `API ${res.status}`,
        err?.error?.line,
      );
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
  const u = (userId: string) => `/v1/users/${encodeURIComponent(userId)}`;
  return {
    mode: 'api',
    importCsv: (userId, { account, filename, importerId, content }) => {
      const q = new URLSearchParams({ account });
      if (filename) q.set('filename', filename);
      if (importerId) q.set('importerId', importerId);
      return call('POST', `${u(userId)}/imports?${q}`, { bytes: content, type: 'text/csv' });
    },
    getImportWarnings: (userId, importId, offset, limit) =>
      call(
        'GET',
        `${u(userId)}/imports/${encodeURIComponent(importId)}/warnings?offset=${offset}&limit=${limit}`,
      ),
    getImportConflicts: (userId, importId, offset, limit) =>
      call(
        'GET',
        `${u(userId)}/imports/${encodeURIComponent(importId)}/conflicts?offset=${offset}&limit=${limit}`,
      ),
    listImports: async (userId) =>
      (await call<{ data: ImportSummary[] }>('GET', `${u(userId)}/imports`)).data,
    listEvents: async (userId, { limit, cursor, eventId }) => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (cursor) q.set('cursor', cursor);
      if (eventId) q.set('eventId', eventId);
      const page = await call<EventPage>('GET', `${u(userId)}/events?${q}`);
      // Older APIs ignore the exact-ID filter; never present another event as the source.
      return eventId
        ? { data: page.data.filter((row) => row.id === eventId), nextCursor: null }
        : page;
    },
    listReceiptTokenDecisions: async (userId) =>
      (await call<{ data: TokenRuleDecision[] }>('GET', `${u(userId)}/receipt-token-rules/history`))
        .data,
    setReceiptTokenRule: (userId, asset, rule) =>
      call('PATCH', `${u(userId)}/receipt-token-rules`, { json: { asset, rule } }),
    listOverrides: async (userId) =>
      (await call<{ data: OverrideRow[] }>('GET', `${u(userId)}/overrides`)).data,
    addOverride: (userId, input) => call('POST', `${u(userId)}/overrides`, { json: input }),
    calculate: (userId, req) => call('POST', `${u(userId)}/calculations`, { json: req }),
  };
}
