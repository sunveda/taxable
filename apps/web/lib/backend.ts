import type { DisposalPreview, ProposedSale, TransferCorrectionGuard } from '@svdt/tax-engine';
import 'server-only';
import { checkDemoSettings } from './public-demo';
import { matchesLedgerFilters, type LedgerEventFilters } from '@svdt/domain';
import type { WarningCode } from '@svdt/importers';
import {
  ApiError,
  type Calculation,
  type CalculateRequest,
  type SavedCalculation,
  type SavedReportFilters,
  type SavedFigure,
  type SavedTotal,
  type ArchivedSourceRows,
  type SavedReportComparison,
  type EventPage,
  type ImportResult,
  type ImportSummary,
  type ImportWarningPage,
  type OverrideAction,
  type OverrideRow,
} from './api-types';
import type { PriceMeta, PriceSnapshot } from './price-snapshots';
import type { OpeningMeta, OpeningBalance } from './opening-balances';
import type { Statement, StatementMeta } from './broker-statements';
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
  readonly readOnly: boolean;
  savePrices(userId: string, content: Uint8Array): Promise<PriceMeta>;
  listPrices(
    userId: string,
    cursor?: string,
  ): Promise<{ data: PriceMeta[]; nextCursor: string | null }>;
  getPrices(userId: string, id: string): Promise<PriceSnapshot>;
  saveOpening(userId: string, content: Uint8Array): Promise<OpeningMeta>;
  listOpenings(
    userId: string,
    cursor?: string,
  ): Promise<{ data: OpeningMeta[]; nextCursor: string | null }>;
  getOpening(userId: string, id: string): Promise<OpeningBalance>;
  importCsv(
    userId: string,
    input: { account: string; filename: string | null; importerId?: string; content: Uint8Array },
  ): Promise<ImportResult>;
  importStatement(
    userId: string,
    account: string,
    taxYear: number,
    content: Uint8Array,
  ): Promise<StatementMeta>;
  listStatements(
    userId: string,
    account: string,
    taxYear: number,
    cursor?: string,
  ): Promise<{ data: StatementMeta[]; nextCursor: string | null }>;
  getStatementSource(userId: string, id: string): Promise<Response>;
  getStatement(userId: string, id: string): Promise<Statement>;
  exportLedger(
    userId: string,
    format: 'json' | 'csv',
    filters?: LedgerEventFilters,
  ): Promise<Response>;
  getLedgerSummary(userId: string): Promise<{ eventCount: number; sourceAccountCount: number }>;
  exportImportConflicts(userId: string, importId: string): Promise<Response>;
  exportImportWarnings(
    userId: string,
    importId: string,
    code?: WarningCode,
    line?: number,
  ): Promise<Response>;
  getImportWarnings(
    userId: string,
    importId: string,
    offset: number,
    limit: number,
    code?: WarningCode,
    line?: number,
  ): Promise<ImportWarningPage>;
  listImports(userId: string, includeChecksums?: boolean): Promise<ImportSummary[]>;
  listEvents(
    userId: string,
    opts: {
      limit: number;
      cursor?: string;
      includeTotal?: boolean;
      eventId?: string;
      includeSourceRows?: boolean;
    } & LedgerEventFilters,
  ): Promise<EventPage>;
  listOverrides(userId: string): Promise<OverrideRow[]>;
  addOverride(
    userId: string,
    input: {
      eventId: string;
      action: OverrideAction;
      note?: string;
      match?: TransferCorrectionGuard;
    },
  ): Promise<OverrideRow>;
  listSavedCalculations(
    userId: string,
    cursor?: string,
    baseline?: string,
    filters?: SavedReportFilters,
  ): Promise<{
    data: SavedCalculation[];
    filters?: SavedReportFilters;
    nextCursor: string | null;
    previousCursor?: string;
    baseline?: SavedCalculation | null;
  }>;
  explainFigure(userId: string, reportId: string, path: string): Promise<SavedFigure>;
  explainTotal(userId: string, reportId: string, path: string, offset: string): Promise<SavedTotal>;
  savedSource(userId: string, reportId: string, eventId: string): Promise<ArchivedSourceRows>;
  compareSavedReports(
    userId: string,
    before: string,
    after: string,
    offset: string,
  ): Promise<SavedReportComparison>;
  previewReport(
    userId: string,
    before: string,
    req: Omit<CalculateRequest, 'archiveReportId'>,
    offset: string,
    after?: string,
  ): Promise<SavedReportComparison>;
  downloadPreview(
    userId: string,
    before: string,
    after: string,
    req: Omit<CalculateRequest, 'archiveReportId'>,
  ): Promise<Response>;
  downloadSavedComparison(userId: string, before: string, after: string): Promise<Response>;
  downloadSavedCalculation(userId: string, reportId: string, verify?: boolean): Promise<Response>;
  previewSale(
    userId: string,
    proposal: ProposedSale &
      Pick<
        CalculateRequest,
        | 'jurisdiction'
        | 'timeZone'
        | 'methods'
        | 'priceSnapshotId'
        | 'openingBalanceId'
        | 'specificIdentifications'
      >,
  ): Promise<DisposalPreview>;
  calculate(userId: string, req: CalculateRequest): Promise<Calculation>;
}

export function getBackend(): Backend {
  checkDemoSettings();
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
  const request = async (
    method: string,
    path: string,
    body?: { json: unknown } | { bytes: Uint8Array; type: string },
  ): Promise<Response> => {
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
        error?: {
          code?: string;
          message?: string;
          line?: number;
          column?: string;
          matchingImporterIds?: string[];
        };
      } | null;
      throw new ApiError(
        res.status,
        err?.error?.code ?? 'http_error',
        err?.error?.message ?? `API ${res.status}`,
        err?.error?.line,
        err?.error?.column,
        err?.error?.matchingImporterIds,
      );
    }
    return res;
  };
  const call = async <T>(...args: Parameters<typeof request>): Promise<T> => {
    const res = await request(...args);
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
  const u = (userId: string) => `/v1/users/${encodeURIComponent(userId)}`;
  return {
    mode: 'api',
    readOnly: false,
    previewSale: (userId, proposal) =>
      call('POST', u(userId) + '/preview-disposal', { json: proposal }),
    savePrices: (userId, content) =>
      call('POST', u(userId) + '/price-snapshots', { bytes: content, type: 'application/json' }),
    listPrices: (userId, cursor) =>
      call(
        'GET',
        u(userId) + '/price-snapshots' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
      ),
    getPrices: (userId, id) =>
      call('GET', u(userId) + '/price-snapshots/' + encodeURIComponent(id)),
    saveOpening: (userId, content) =>
      call('POST', u(userId) + '/opening-balances', { bytes: content, type: 'application/json' }),
    listOpenings: (userId, cursor) =>
      call(
        'GET',
        u(userId) + '/opening-balances' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
      ),
    getOpening: (userId, id) =>
      call('GET', u(userId) + '/opening-balances/' + encodeURIComponent(id)),
    importStatement: (userId, account, taxYear, content) => {
      const query = new URLSearchParams({ account, taxYear: String(taxYear) });
      return call('POST', `${u(userId)}/broker-statements?${query}`, {
        bytes: content,
        type: 'text/csv',
      });
    },
    listStatements: (userId, account, taxYear, cursor) => {
      const query = new URLSearchParams({ account, taxYear: String(taxYear) });
      if (cursor) query.set('cursor', cursor);
      return call('GET', `${u(userId)}/broker-statements?${query}`);
    },
    getStatementSource: (userId, id) =>
      request('GET', `${u(userId)}/broker-statements/${encodeURIComponent(id)}/source`),
    getStatement: (userId, id) =>
      call('GET', `${u(userId)}/broker-statements/${encodeURIComponent(id)}`),
    exportLedger: async (userId, format, filters) => {
      const q = new URLSearchParams({ format, ...filters });
      const file = await request(
        'GET',
        `${u(userId)}/ledger-export${filters ? '/selection' : ''}?${q}`,
      );
      if (filters?.eventId && file.headers.get('X-Svdt-Event-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot export one transaction.');
      }
      if (filters?.importId && file.headers.get('X-Svdt-Import-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot export one import.');
      }
      if (filters?.fromYear && file.headers.get('X-Svdt-From-Year-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(
          502,
          'unsupported_filter',
          'This API cannot export a reporting year range.',
        );
      }
      if (filters?.throughYear && file.headers.get('X-Svdt-Through-Year-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(
          502,
          'unsupported_filter',
          'This API cannot export through a reporting year.',
        );
      }
      if (filters?.asset && file.headers.get('X-Svdt-Asset-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot export an asset selection.');
      }
      if (filters?.wallet && file.headers.get('X-Svdt-Wallet-Filter') !== 'applied') {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot export a wallet selection.');
      }
      return file;
    },
    importCsv: (userId, { account, filename, importerId, content }) => {
      const q = new URLSearchParams({ account });
      if (filename) q.set('filename', filename);
      if (importerId) q.set('importerId', importerId);
      return call('POST', `${u(userId)}/imports?${q}`, { bytes: content, type: 'text/csv' });
    },
    getLedgerSummary: (userId) => call('GET', `${u(userId)}/ledger-summary`),
    exportImportConflicts: async (userId, importId) => {
      const file = await request(
        'GET',
        `${u(userId)}/imports/${encodeURIComponent(importId)}/conflicts.csv`,
      );
      if (
        file.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'text/csv' ||
        file.headers.get('Content-Disposition') !==
          'attachment; filename="svdt-import-conflicts.csv"'
      ) {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'invalid_response', 'Unconfirmed conflict export');
      }
      return file;
    },
    exportImportWarnings: async (userId, importId, code, line) => {
      const filters = new URLSearchParams();
      if (code) filters.set('code', code);
      if (line !== undefined) filters.set('line', String(line));
      const query = filters.size ? '?' + filters : '';
      const file = await request(
        'GET',
        `${u(userId)}/imports/${encodeURIComponent(importId)}/warnings.csv${query}`,
      );
      if (
        file.headers.get('X-Svdt-Warning-Code') !== (code ?? 'all') ||
        (file.headers.get('X-Svdt-Warning-Line') ?? 'all') !== (line?.toString() ?? 'all') ||
        file.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'text/csv'
      ) {
        void file.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'Unconfirmed warning export');
      }
      return file;
    },
    getImportWarnings: (userId, importId, offset, limit, code, line) => {
      const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
      if (code) query.set('code', code);
      if (line !== undefined) query.set('line', String(line));
      return call('GET', `${u(userId)}/imports/${encodeURIComponent(importId)}/warnings?${query}`);
    },
    listImports: async (userId, includeChecksums = false) => {
      const suffix = includeChecksums ? '?includeChecksums=true' : '';
      return (await call<{ data: ImportSummary[] }>('GET', u(userId) + '/imports' + suffix)).data;
    },
    listEvents: async (
      userId,
      {
        limit,
        cursor,
        eventId,
        includeSourceRows,
        importId,
        account,
        wallet,
        asset,
        kind,
        fromYear,
        throughYear,
        timeZone,
        includeTotal,
      },
    ) => {
      const q = new URLSearchParams({ limit: String(limit) });
      if (includeTotal) q.set('includeTotal', 'true');
      if (importId) q.set('importId', importId);
      if (account) q.set('account', account);
      if (wallet) q.set('wallet', wallet);
      if (asset) q.set('asset', asset);
      if (fromYear) q.set('fromYear', fromYear);
      if (throughYear) q.set('throughYear', throughYear);
      if (timeZone) q.set('timeZone', timeZone);
      if (kind) q.set('kind', kind);
      if (cursor) q.set('cursor', cursor);
      if (eventId) {
        q.set('eventId', eventId);
        if (includeSourceRows) q.set('includeSourceRows', 'true');
      }
      const response = await request('GET', `${u(userId)}/events?${q}`);
      if (importId && response.headers.get('X-Svdt-Import-Filter') !== 'applied') {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot list one import.');
      }
      if (fromYear && response.headers.get('X-Svdt-From-Year-Filter') !== 'applied') {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(
          502,
          'unsupported_filter',
          'This API cannot list a reporting year range.',
        );
      }
      if (throughYear && response.headers.get('X-Svdt-Through-Year-Filter') !== 'applied') {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(
          502,
          'unsupported_filter',
          'This API cannot list through a reporting year.',
        );
      }
      if (asset && response.headers.get('X-Svdt-Asset-Filter') !== 'applied') {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(502, 'unsupported_filter', 'This API cannot list an asset selection.');
      }
      const page: EventPage = await response.json();
      if (wallet && response.headers.get('X-Svdt-Wallet-Filter') !== 'applied') delete page.total;
      // Older servers ignore unknown query parameters. Keep their page cursor usable,
      // but never show a different account, kind, or event as a match.
      if (!eventId && !importId && !account && !wallet && !asset && !kind && !throughYear)
        return page;
      const filters = {
        ...(importId && { importId }),
        ...(account && { account }),
        ...(wallet && { wallet }),
        ...(asset && { asset }),
        ...(fromYear && { fromYear }),
        ...(throughYear && timeZone && { throughYear, timeZone }),
        ...(kind && { kind }),
      };
      return {
        ...page,
        data: page.data.filter(
          (row) => (!eventId || row.id === eventId) && matchesLedgerFilters(row, filters),
        ),
        nextCursor: eventId ? null : page.nextCursor,
      };
    },
    listOverrides: async (userId) =>
      (await call<{ data: OverrideRow[] }>('GET', `${u(userId)}/overrides`)).data,
    addOverride: (userId, input) =>
      call('POST', `${u(userId)}/overrides${input.match ? '/matched-transfer' : ''}`, {
        json: input,
      }),
    listSavedCalculations: (userId, cursor, baseline, filters) => {
      const query = new URLSearchParams();
      if (cursor) query.set('cursor', cursor);
      if (baseline) query.set('baseline', baseline);
      if (filters?.jurisdiction) query.set('jurisdiction', filters.jurisdiction);
      if (filters?.taxYear) query.set('taxYear', String(filters.taxYear));
      if (filters?.order) query.set('order', filters.order);
      return call('GET', u(userId) + '/calculations' + (query.size ? '?' + query : ''));
    },
    explainFigure: (userId, reportId, path) =>
      call(
        'GET',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(reportId) +
          '/explain?' +
          new URLSearchParams({ path }),
      ),
    explainTotal: (userId, reportId, path, offset) =>
      call(
        'GET',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(reportId) +
          '/explain?' +
          new URLSearchParams({ path, offset }),
      ),
    savedSource: (userId, reportId, eventId) =>
      call(
        'GET',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(reportId) +
          '/sources?' +
          new URLSearchParams({ eventId }),
      ),
    compareSavedReports: (userId, before, after, offset) =>
      call(
        'GET',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(before) +
          '/compare?' +
          new URLSearchParams({ after, offset }),
      ),
    previewReport: (userId, before, req, offset, after) =>
      call(
        'POST',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(before) +
          '/preview?' +
          new URLSearchParams({ offset, ...(after && { after }) }),
        { json: req },
      ),
    downloadPreview: (userId, before, after, req) =>
      request(
        'POST',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(before) +
          '/preview?' +
          new URLSearchParams({ after, download: '1' }),
        { json: req },
      ),
    downloadSavedComparison: (userId, before, after) =>
      request(
        'GET',
        u(userId) +
          '/calculations/' +
          encodeURIComponent(before) +
          '/compare?' +
          new URLSearchParams({ after, download: '1' }),
      ),
    downloadSavedCalculation: async (userId, reportId, verify = false) => {
      const path = u(userId) + '/calculations/' + encodeURIComponent(reportId);
      const response = await request('GET', path + (verify ? '?verify=1' : ''));
      if (verify && response.headers.get('Content-Location') !== path) {
        void response.body?.cancel().catch(() => {});
        throw new ApiError(
          502,
          'verification_unconfirmed',
          'The API did not confirm the saved report.',
        );
      }
      return response;
    },
    calculate: async (userId, req) => {
      const path = u(userId) + '/calculations';
      const res = await request('POST', path, { json: req });
      if (
        req.archiveReportId &&
        res.headers.get('Content-Location') !== path + '/' + req.archiveReportId
      )
        throw new ApiError(502, 'archive_unconfirmed', 'The API did not confirm the saved report.');
      return (await res.json()) as Calculation;
    },
  };
}
