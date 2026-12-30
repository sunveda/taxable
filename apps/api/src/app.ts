import { verifyArchives } from './archive-verification';
import {
  JapaneseTotalExplanation,
  UsOrdinaryIncomeExplanation,
  UsTermTotalExplanation,
} from './record-total-explanation';
import { importConflictCsv, isTimeZone, localDate } from '@svdt/domain';
import { FormTotalExplanation } from './form-total-explanation';
import { hash } from 'node:crypto';
import { ledgerExportRoute, selectionExportRoute, exportLedger } from './ledger-export';
import { normalizeOpeningBalances } from '@svdt/domain';
import { normalizeQuotes } from './price-snapshots';
import { compareSavedReports } from './report-comparison';
import {
  collectSavedSources,
  collectReferencedSources,
  ExplainFigureQuery,
  FigureExplanation,
  explainSavedFigure,
} from './report-explanation';
import {
  reportCorrectionHistory,
  reportMatchedSourceCorrections,
} from '@svdt/tax-engine/report-provenance';
import { digest, sealReport, verifyReport } from './report-provenance';
import { unreportedSalesWorksheet, WorksheetInputError } from './unreported-sales';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  addOverride,
  brokerStatementsForWorksheet,
  authenticate,
  createUser,
  getBrokerStatement,
  getBrokerStatementSource,
  getPriceSnapshot,
  listPriceSnapshots,
  getOpeningBalance,
  listOpeningBalances,
  saveOpeningBalance,
  saveCalculation,
  listSavedCalculations,
  previousSavedCalculationCursor,
  getSavedCalculationMeta,
  getSavedCalculation,
  getSavedCalculationEvidence,
  savePriceSnapshot,
  listBrokerStatements,
  saveBrokerStatement,
  getImportSource,
  verifyUploads,
  getUser,
  getLedgerSummary,
  countLedgerEvents,
  getImportConflictLocations,
  getImportWarningLines,
  getImportWarnings,
  listEvents,
  listEarlierSourceEvents,
  listImports,
  listOverrides,
  loadLedgerWithImports,
  loadLedger,
  lockLedgerOwner,
  type Tx,
  loadTransferCandidates,
  overrideTargetExists,
  purgeUser,
  saveImport,
  withoutTenant,
  withTenant,
  type Caller,
  type Database,
} from '@svdt/db';
import {
  BrokerStatementError,
  InvalidCsvQuoteError,
  parseBrokerStatement,
  csvImporters,
  decodeText,
  generatedWithdrawalFees,
  importCsv,
  savedWarningCsv,
  linkEarlierImportEntries,
  canLinkImportWarning,
  reportTransferMatches,
  readSourceRows,
  AmbiguousFormatError,
  UnknownFormatError,
  UnclosedCsvQuoteError,
  CsvInputError,
} from '@svdt/importers';
import { getRulePack, UnsupportedTaxYearError } from '@svdt/rule-packs';
import {
  calculate,
  matchLedgerTransfers,
  canRecordSpam,
  isCurrentLedgerTransfer,
  currentTransferCorrection,
  IdentificationError,
  previewDisposal,
  reconcileBrokerStatement,
  type CalculationInput,
  type Override,
} from '@svdt/tax-engine';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from 'hono';
import {
  BrokerStatementListQuery,
  BrokerStatementMeta,
  BrokerStatementPage,
  BrokerStatementParams,
  BrokerStatementQuery,
  BrokerStatementSchema,
  CalculateBody,
  DisposalPreviewBody,
  DisposalPreviewResult,
  CompareReportsQuery,
  PreviewBody,
  PreviewQuery,
  ReportComparison,
  SavedCalculationPage,
  SavedCalculationListQuery,
  SavedCalculationParams,
  SavedCalculationQuery,
  SavedSourceQuery,
  SavedSourceRows,
  OpeningBalanceBody,
  OpeningBalanceMeta,
  OpeningBalanceParams,
  SnapshotListQuery,
  OpeningBalancePage,
  OpeningBalance,
  PriceSnapshotBody,
  PriceSnapshotMeta,
  PriceSnapshotParams,
  PriceSnapshotPage,
  PriceSnapshot,
  CalculationSchema,
  CreateOverrideBody,
  MatchedOverrideBody,
  CreateUserBody,
  ErrorSchema,
  EventPageSchema,
  EventsQuery,
  ImportQuery,
  ImportIdParams,
  WarningPageQuery,
  WarningPageSchema,
  ImportListSchema,
  ImportListQuery,
  ImportSchema,
  LedgerSummarySchema,
  OkSchema,
  OverrideListSchema,
  OverrideSchema,
  UploadVerification,
  ArchiveVerification,
  UserIdParams,
  UserSchema,
} from './schemas';

type Env = { Variables: { caller: Caller } };

// Leave room for request overhead on Lambda Function URLs.
// Larger files need presigned uploads to S3 (sunveda/iac, taxable/).
const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

const errorBody = (code: string, message: string) => ({ error: { code, message } });
const err = (description: string) => ({
  content: { 'application/json': { schema: ErrorSchema } },
  description,
});
const ok = <S extends z.ZodType>(schema: S, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});
const security = [{ ApiKey: [] }];

function calculationOverrides(rows: Awaited<ReturnType<typeof listOverrides>>): Override[] {
  return rows.map((o) => ({
    id: o.id,
    eventId: o.eventId,
    createdAt: o.createdAt,
    author: o.author,
    ...(o.note ? { note: o.note } : {}),
    action: o.action as Override['action'],
  }));
}

/**
 * The HTTP API (ADR-0011). Partner-style surface: a tenant API key acts on that tenant's
 * users under `/v1/users/{userId}`. Our own web and mobile apps will be clients of it too.
 */
export function createApp(database: Database) {
  const app = new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const first = result.error.issues[0];
        const where = first?.path.length ? `${first.path.join('.')}: ` : '';
        return c.json(errorBody('invalid_request', `${where}${first?.message ?? 'invalid'}`), 400);
      }
    },
  });

  app.openAPIRegistry.registerComponent('securitySchemes', 'ApiKey', {
    type: 'http',
    scheme: 'bearer',
    description: 'A tenant API key: `Authorization: Bearer svdt_…`.',
  });

  app.onError((e, c) => {
    console.error(e);
    return c.json(errorBody('internal', 'Internal error'), 500);
  });
  app.notFound((c) => c.json(errorBody('not_found', 'No such route'), 404));

  app.use('/v1/users/*', auth(database));
  app.use('/v1/users', auth(database));

  const tenant = <T>(c: Context<Env>, fn: Parameters<typeof withTenant<T>>[2]) =>
    withTenant(database, c.var.caller.tenantId, fn);

  // After waiting on the owner, subsequent statements must see the preceding writer's commit.
  const ledgerWrite = <T>(c: Context<Env>, userId: string, fn: (tx: Tx) => Promise<T>) =>
    withTenant(
      database,
      c.var.caller.tenantId,
      async (tx) => {
        if (!(await lockLedgerOwner(tx, c.var.caller.tenantId, userId))) return null;
        return fn(tx);
      },
      { isolationLevel: 'read committed' },
    );

  // --- Meta -------------------------------------------------------------------------------
  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/health',
      responses: { 200: ok(OkSchema, 'The API is up') },
    }),
    (c) => c.json({ ok: true as const }, 200),
  );
  app.doc31('/v1/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'svdt API', version: '0.1.0' },
  });

  // --- Users ------------------------------------------------------------------------------
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users',
      security,
      request: { body: { content: { 'application/json': { schema: CreateUserBody } } } },
      responses: {
        201: ok(UserSchema, 'Created'),
        401: err('Missing or invalid API key'),
        409: err('A user with this externalRef already exists'),
      },
    }),
    async (c) => {
      const { externalRef } = c.req.valid('json');
      const { tenantId } = c.var.caller;
      const user = await tenant(c, (tx) => createUser(tx, tenantId, externalRef ?? null));
      if (!user) return c.json(errorBody('conflict', 'externalRef already in use'), 409);
      return c.json(user, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}',
      security,
      request: { params: UserIdParams },
      responses: {
        200: ok(UserSchema, 'The user'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const user = await tenant(c, (tx) => getUser(tx, c.var.caller.tenantId, userId));
      if (!user) return c.json(noUser, 404);
      return c.json(user, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/v1/users/{userId}',
      security,
      description: 'Permanently deletes the user and all their data: raw files, events, overrides.',
      request: { params: UserIdParams },
      responses: {
        204: { description: 'Deleted' },
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const purged = await tenant(c, (tx) => purgeUser(tx, userId));
      if (!purged) return c.json(noUser, 404);
      return c.body(null, 204);
    },
  );

  // --- Broker-reported figures -----------------------------------------------------------
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/broker-statements',
      security,
      description:
        'Save a normalized 1099-DA statement CSV separately from the transaction ledger. Identical bytes for the same account and year return the existing snapshot.',
      middleware: [
        bodyLimit({
          maxSize: 1024 * 1024,
          onError: (c) => c.json(errorBody('too_large', 'Statement exceeds 1 MiB'), 413),
        }),
      ] as const,
      request: {
        params: UserIdParams,
        query: BrokerStatementQuery,
        body: {
          required: true,
          content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } },
        },
      },
      responses: {
        200: ok(BrokerStatementMeta, 'Already imported'),
        201: ok(BrokerStatementMeta, 'Statement saved'),
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('No such user'),
        413: err('Statement too large'),
        415: err('Expected text/csv'),
        422: err('Invalid statement CSV'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { account, taxYear } = c.req.valid('query');
      if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'text/csv')
        return c.json(errorBody('unsupported_media_type', 'Use text/csv'), 415);
      const content = new Uint8Array(await c.req.arrayBuffer());
      let text: string;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(content);
      } catch {
        return c.json(errorBody('invalid_statement', 'Use a UTF-8 statement CSV'), 422);
      }
      let lines;
      try {
        lines = parseBrokerStatement(text, taxYear);
      } catch (e) {
        if (
          e instanceof BrokerStatementError ||
          e instanceof InvalidCsvQuoteError ||
          e instanceof UnclosedCsvQuoteError
        )
          return c.json(
            { error: { code: 'invalid_statement', line: e.line, message: e.message } },
            422,
          );
        throw e;
      }
      const { tenantId } = c.var.caller;
      const result = await tenant(c, (tx) =>
        saveBrokerStatement(tx, {
          tenantId,
          userId,
          accountName: account,
          taxYear,
          content,
          lines,
        }),
      );
      if (!result) return c.json(noUser, 404);
      const { statement, created } = result;
      return c.json(
        { ...statement, createdAt: statement.createdAt.toISOString() },
        created ? 201 : 200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/broker-statements',
      security,
      description: 'Page through saved statement snapshots for one account and tax year.',
      request: { params: UserIdParams, query: BrokerStatementListQuery },
      responses: {
        200: ok(BrokerStatementPage, 'Statement snapshots'),
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { account, taxYear, cursor } = c.req.valid('query');
      const { tenantId } = c.var.caller;
      const rows = await tenant(c, async (tx) =>
        (await getUser(tx, tenantId, userId))
          ? listBrokerStatements(tx, tenantId, userId, account, taxYear, cursor)
          : null,
      );
      if (!rows) return c.json(noUser, 404);
      const page = rows.slice(0, 50);
      return c.json(
        {
          data: page.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
          nextCursor: rows.length > 50 ? page[49]!.id : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/broker-statements/{statementId}',
      security,
      description: 'Read the broker-reported figures and their source line numbers.',
      request: { params: BrokerStatementParams },
      responses: {
        200: ok(BrokerStatementSchema, 'Statement with source lines'),
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('No such statement'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, statementId } = c.req.valid('param');
      const row = await tenant(c, (tx) =>
        getBrokerStatement(tx, c.var.caller.tenantId, userId, statementId),
      );
      if (!row) return c.json(errorBody('not_found', 'No such statement'), 404);
      return c.json({ ...row, createdAt: row.createdAt.toISOString() }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/broker-statements/{statementId}/source',
      security,
      description: 'Download the exact bytes submitted for one broker statement snapshot.',
      request: { params: BrokerStatementParams },
      responses: {
        200: {
          description: 'Original uploaded CSV with its stored SHA-256 digest',
          headers: {
            'X-Content-SHA256': { schema: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
          },
          content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
        },
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('No such statement'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, statementId } = c.req.valid('param');
      const source = await tenant(c, (tx) =>
        getBrokerStatementSource(tx, c.var.caller.tenantId, userId, statementId),
      );
      if (!source) return c.json(errorBody('not_found', 'No such statement'), 404);
      return c.body(new Uint8Array(source.content), 200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="broker-statement-${statementId}.csv"`,
        'X-Content-SHA256': source.sha256,
        'X-Content-Type-Options': 'nosniff',
      });
    },
  );

  // --- Imports and events -----------------------------------------------------------------
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/imports',
      security,
      description:
        'Uploads an exchange CSV export. The format is detected unless `importerId` is given. ' +
        'The raw file is kept; events are upserted by id, so re-importing is safe.',
      middleware: [
        bodyLimit({
          maxSize: MAX_IMPORT_BYTES,
          onError: (c) => c.json(errorBody('too_large', 'File is larger than 4 MB'), 413),
        }),
      ] as const,
      request: {
        params: UserIdParams,
        query: ImportQuery,
        body: {
          required: true,
          content: { 'text/csv': { schema: { type: 'string', format: 'binary' } } },
        },
      },
      responses: {
        201: ok(ImportSchema, 'Imported'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
        413: err('File too large'),
        422: err('Unrecognized format or invalid CSV input'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const { account, importerId, filename } = c.req.valid('query');
      const content = new Uint8Array(await c.req.arrayBuffer());
      if (content.byteLength === 0) return c.json(errorBody('invalid_request', 'Empty file'), 400);
      if (importerId && !csvImporters.some((i) => i.id === importerId)) {
        return c.json(errorBody('invalid_request', `Unknown importerId "${importerId}"`), 400);
      }
      const { text, encoding } = decodeText(content);
      let parsed;
      try {
        parsed = importCsv(text, { accountId: account, ...(importerId ? { importerId } : {}) });
      } catch (e) {
        if (e instanceof CsvInputError) {
          return c.json(
            {
              error: {
                code: e.code,
                message: e.message,
                line: e.line,
                ...(e.column ? { column: e.column } : {}),
              },
            },
            422,
          );
        }
        if (e instanceof AmbiguousFormatError) {
          return c.json(
            {
              error: {
                code: 'ambiguous_format',
                message: e.message,
                matchingImporterIds: e.matchingImporterIds,
              },
            },
            422,
          );
        }
        if (e instanceof UnknownFormatError) {
          return c.json(errorBody('unknown_format', e.message), 422);
        }
        throw e;
      }
      const { tenantId } = c.var.caller;
      const saved = await ledgerWrite(c, userId, async (tx) => {
        const receipt = await saveImport(tx, {
          tenantId,
          userId,
          accountName: account,
          content,
          filename: filename ?? null,
          encoding,
          importerId: parsed.importer.id,
          stats: parsed.stats,
          warnings: parsed.warnings,
          ...(parsed.priorEventIdsByLine && {
            warningCandidates: parsed.priorEventIdsByLine,
          }),
          events: parsed.events,
          ...(parsed.pairedWithdrawals && { pairedWithdrawals: parsed.pairedWithdrawals }),
          ...(parsed.canonicalSourceRows && {
            withdrawalFeeCorrection: {
              sourceEventIds: parsed.canonicalSourceRows
                .filter((row) => !row.generatesFeeEvent)
                .map((row) => row.id),
              generatedFees: (content) => generatedWithdrawalFees(content, account),
            },
          }),
        });
        const warnings = await linkEarlierImportEntries(parsed, (ids, match) =>
          listEarlierSourceEvents(
            tx,
            tenantId,
            userId,
            account,
            parsed.importer.id,
            receipt,
            ids,
            match,
          ),
        );
        return { ...receipt, warnings };
      });
      if (!saved) return c.json(noUser, 404);
      return c.json(
        {
          ...saved,
          importer: {
            id: parsed.importer.id,
            name: parsed.importer.name,
            status: parsed.importer.format.status,
          },
          encoding,
          stats: parsed.stats,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/imports',
      security,
      description: 'Every file imported for the user, newest first.',
      request: { params: UserIdParams, query: ImportListQuery },
      responses: {
        200: ok(ImportListSchema, 'Imports'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const { tenantId } = c.var.caller;
      const rows = await tenant(c, async (tx) => {
        if (!(await getUser(tx, tenantId, userId))) return null;
        return listImports(tx, tenantId, userId, c.req.valid('query').includeChecksums === 'true');
      });
      if (!rows) return c.json(noUser, 404);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ data: rows }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/ledger-summary',
      security,
      description:
        'Current normalized transaction count and distinct upload accounts across all years.',
      request: { params: UserIdParams },
      responses: {
        200: ok(LedgerSummarySchema, 'Current ledger counts'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const { tenantId } = c.var.caller;
      const summary = await tenant(c, async (tx) => {
        if (!(await getUser(tx, tenantId, userId))) return null;
        return getLedgerSummary(tx, tenantId, userId);
      });
      if (!summary) return c.json(noUser, 404);
      c.header('Cache-Control', 'private, no-store');
      return c.json(summary, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/imports/{importId}/conflicts.csv',
      security,
      description:
        'Download recorded ID conflicts by source line, without transaction identifiers or raw values.',
      request: { params: ImportIdParams, query: z.object({}).strict() },
      responses: {
        200: {
          description: 'All recorded conflict locations',
          content: { 'text/csv': { schema: { type: 'string' } } },
        },
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No recorded conflict report'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, importId } = c.req.valid('param');
      const locations = await tenant(c, (tx) =>
        getImportConflictLocations(tx, c.var.caller.tenantId, userId, importId),
      );
      if (!locations) return c.json(errorBody('not_found', 'No recorded conflict report'), 404);
      return c.body(importConflictCsv(locations), 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="svdt-import-conflicts.csv"',
        'X-Content-Type-Options': 'nosniff',
      });
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/imports/{importId}/warnings.csv',
      security,
      description: 'Download all matching warning codes and source lines in source order.',
      request: {
        params: ImportIdParams,
        query: WarningPageQuery.pick({ code: true, line: true }).strict(),
      },
      responses: {
        200: {
          description: 'Saved warning locations across all pages',
          headers: {
            'X-Svdt-Warning-Code': { schema: { type: 'string' } },
            'X-Svdt-Warning-Line': { schema: { type: 'string' } },
          },
          content: { 'text/csv': { schema: { type: 'string' } } },
        },
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('Import not found'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, importId } = c.req.valid('param');
      const { code, line } = c.req.valid('query');
      const lines = await tenant(c, (tx) =>
        getImportWarningLines(tx, c.var.caller.tenantId, userId, importId),
      );
      if (!lines) return c.json(errorBody('not_found', 'Import not found'), 404);
      return c.body(savedWarningCsv(lines, code, line), 200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="svdt-import-warnings.csv"',
        'X-Content-Type-Options': 'nosniff',
        'X-Svdt-Warning-Code': code ?? 'all',
        'X-Svdt-Warning-Line': line?.toString() ?? 'all',
      });
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/imports/{importId}/warnings',
      security,
      description:
        'Saved warnings for one import in source order. Optional warning code and physical CSV start line filters apply before pagination.',
      request: { params: ImportIdParams, query: WarningPageQuery },
      responses: {
        200: ok(WarningPageSchema, 'A page of import warnings'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('Import not found'),
      },
    }),
    async (c) => {
      const { userId, importId } = c.req.valid('param');
      const { offset, limit, code, line } = c.req.valid('query');
      const { tenantId } = c.var.caller;
      const page = await tenant(c, async (tx) => {
        const saved = await getImportWarnings(
          tx,
          tenantId,
          userId,
          importId,
          offset,
          limit,
          code,
          line,
        );
        if (!saved) return null;
        const { importerId, sha256, warningCandidates, ...page } = saved;
        if (!page.data.some((warning) => canLinkImportWarning(importerId, warning.code)))
          return page;
        let candidates: ReadonlyMap<number, readonly string[]> | null = warningCandidates;
        if (candidates === null) {
          // Receipts written before the candidate column still use the retained source.
          const source = await getImportSource(tx, tenantId, userId, importId);
          if (!source) return page;
          try {
            const parsed = importCsv(decodeText(source.content).text, {
              accountId: page.accountName,
              importerId,
            });
            if (!parsed.priorEventIdsByLine) return page;
            candidates = parsed.priorEventIdsByLine;
          } catch (error) {
            if (
              error instanceof InvalidCsvQuoteError ||
              error instanceof CsvInputError ||
              error instanceof UnknownFormatError
            )
              return page;
            throw error;
          }
        }
        const data = await linkEarlierImportEntries(
          { importer: { id: importerId }, warnings: page.data, priorEventIdsByLine: candidates },
          (ids, match) =>
            listEarlierSourceEvents(
              tx,
              tenantId,
              userId,
              page.accountName,
              importerId,
              { importId, sha256 },
              ids,
              match,
            ),
        );
        return { ...page, data };
      });
      if (!page) return c.json(errorBody('not_found', 'Import not found'), 404);
      c.header('Cache-Control', 'private, no-store');
      return c.json({ ...page, ...(code && { code }), ...(line !== undefined && { line }) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/events',
      security,
      description: 'Normalized ledger events, oldest first.',
      request: { params: UserIdParams, query: EventsQuery },
      responses: {
        200: ok(EventPageSchema, 'A page of events'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const {
        limit,
        cursor,
        eventId,
        includeSourceRows,
        importId,
        includeTotal,
        fromYear,
        throughYear,
        timeZone,
        account,
        wallet,
        asset,
        kind,
      } = c.req.valid('query');
      const withSource = includeSourceRows === 'true';
      if (withSource && (!eventId || cursor))
        return c.json(
          errorBody('invalid_request', 'Source rows require one eventId without a cursor'),
          400,
        );
      const after = cursor ? decodeCursor(cursor) : undefined;
      if (cursor && !after) return c.json(errorBody('invalid_request', 'Bad cursor'), 400);
      const { tenantId } = c.var.caller;
      const filters = {
        ...(importId && { importId: importId.toLowerCase() }),
        ...(account && { account }),
        ...(wallet && { wallet }),
        ...(asset && { asset }),
        ...(fromYear && { fromYear }),
        ...(throughYear && timeZone && { throughYear, timeZone }),
        ...(kind && { kind }),
        ...(eventId && { eventId }),
      };
      const result = await withTenant(
        database,
        tenantId,
        async (tx) => {
          if (!(await getUser(tx, tenantId, userId))) return null;
          const rows = await listEvents(tx, tenantId, userId, {
            limit: limit + 1,
            ...filters,
            ...(after ? { after } : {}),
          });
          const row = rows[0];
          const source =
            withSource && row?.event.sourceRef
              ? await getImportSource(tx, tenantId, userId, row.importId)
              : undefined;
          const total =
            includeTotal === 'true'
              ? await countLedgerEvents(tx, tenantId, userId, filters)
              : undefined;
          return { rows, source, total };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
      if (!result) return c.json(noUser, 404);
      if (importId) c.header('X-Svdt-Import-Filter', 'applied');
      if (wallet) c.header('X-Svdt-Wallet-Filter', 'applied');
      if (asset) c.header('X-Svdt-Asset-Filter', 'applied');
      if (fromYear) c.header('X-Svdt-From-Year-Filter', 'applied');
      if (throughYear) c.header('X-Svdt-Through-Year-Filter', 'applied');
      const { rows, source } = result;
      const last = rows.length > limit ? rows[limit - 1] : undefined;
      if (withSource) c.header('Cache-Control', 'private, no-store');
      return c.json(
        {
          data: rows.slice(0, limit).map((r) => ({
            ...r,
            event: r.event as unknown as Record<string, unknown>,
            ...(withSource && {
              sourceRows: source
                ? readSourceRows(source.content, r.importerId, r.event.sourceRef)
                : null,
            }),
          })),
          ...(result.total !== undefined && { total: result.total }),
          nextCursor: last ? encodeCursor(last) : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/upload-verification',
      security,
      description:
        'Recheck stored bytes for all imports and broker statement versions. Download aggregate checksums without original files or individual receipt details.',
      request: { params: UserIdParams },
      responses: {
        200: ok(UploadVerification, 'Verified upload summary'),
        400: err('Invalid user ID'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
        409: err('An original upload is missing or inconsistent'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const summary = await verifyUploads(database, c.var.caller.tenantId, userId);
      if (!summary) return c.json(noUser, 404);
      if (summary === 'invalid')
        return c.json(
          errorBody('upload_integrity', 'An original upload is missing or inconsistent.'),
          409,
        );
      c.header('Content-Disposition', 'attachment; filename="svdt-uploads.json"');
      return c.json(summary, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/archive-verification',
      security,
      description:
        'Verify saved calculations, price snapshots and opening balances in one read-only snapshot. Return aggregate counts and checksums.',
      request: { params: UserIdParams },
      responses: {
        200: ok(ArchiveVerification, 'Verified archive summary'),
        400: err('Invalid user ID'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
        409: err('Saved archive failed verification'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const result = await verifyArchives(database, c.var.caller.tenantId, userId);
      if (result === null) return c.json(noUser, 404);
      if (result === 'invalid')
        return c.json(errorBody('archive_integrity', 'Saved archive failed verification.'), 409);
      c.header('Content-Disposition', 'attachment; filename="svdt-archives.json"');
      return c.json(result, 200);
    },
  );

  app.openapi(ledgerExportRoute, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    if (
      c.req.query('eventId') !== undefined ||
      c.req.query('importId') !== undefined ||
      c.req.query('account') !== undefined ||
      c.req.query('kind') !== undefined ||
      c.req.query('wallet') !== undefined ||
      c.req.query('asset') !== undefined ||
      c.req.query('fromYear') !== undefined ||
      c.req.query('throughYear') !== undefined ||
      c.req.query('timeZone') !== undefined
    )
      return c.json(
        errorBody('invalid_request', 'Use /ledger-export/selection for filtered downloads.'),
        400,
      );
    const { format } = c.req.valid('query');
    const { userId } = c.req.valid('param');
    const body = await exportLedger(database, c.var.caller.tenantId, userId, format);
    if (body === null) return c.json(noUser, 404);
    return c.body(body, 200, {
      'Content-Disposition': `attachment; filename="svdt-ledger.${format}"`,
      'Content-Type': format === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
    });
  });

  app.openapi(selectionExportRoute, async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const {
      format,
      eventId,
      importId,
      account,
      wallet,
      asset,
      kind,
      fromYear,
      throughYear,
      timeZone,
    } = c.req.valid('query');
    const { userId } = c.req.valid('param');
    const body = await exportLedger(database, c.var.caller.tenantId, userId, format, {
      ...(eventId && { eventId }),
      ...(importId && { importId: importId.toLowerCase() }),
      ...(account && { account }),
      ...(wallet && { wallet }),
      ...(asset && { asset }),
      ...(fromYear && { fromYear }),
      ...(throughYear && timeZone && { throughYear, timeZone }),
      ...(kind && { kind }),
    });
    if (body === null) return c.json(noUser, 404);
    if (eventId) c.header('X-Svdt-Event-Filter', 'applied');
    if (importId) c.header('X-Svdt-Import-Filter', 'applied');
    if (wallet) c.header('X-Svdt-Wallet-Filter', 'applied');
    if (asset) c.header('X-Svdt-Asset-Filter', 'applied');
    if (fromYear) c.header('X-Svdt-From-Year-Filter', 'applied');
    if (throughYear) c.header('X-Svdt-Through-Year-Filter', 'applied');
    return c.body(body, 200, {
      'Content-Disposition': `attachment; filename="svdt-transactions-selection.${format}"`,
      'Content-Type': format === 'json' ? 'application/json' : 'text/csv; charset=utf-8',
    });
  });

  // --- Overrides (fix queue) --------------------------------------------------------------
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/overrides',
      security,
      description:
        'Records a correction (ADR-0009). Overrides are append-only: to undo one, add a ' +
        '`revoke`. A suggested resolution from a calculation can be posted as-is. `eventId` ' +
        'is a stored event or a matched transfer (`transfer:<withdrawal>><deposit>`). ' +
        'A transfer must be current for the supplied currency or for both reports if untagged. Send action.currency (USD or JPY) with monetary corrections. Omitting it retains legacy behavior in every report currency. To mark an unvalued unmatched deposit as spam, provide its exact account, asset, quantity and timestamp. The decision spans both reports and can be revoked.',
      request: {
        params: UserIdParams,
        body: { content: { 'application/json': { schema: CreateOverrideBody } } },
      },
      responses: {
        201: ok(OverrideSchema, 'Recorded'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
        422: err('No such event'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const body = c.req.valid('json');
      const { tenantId, keyName } = c.var.caller;
      const result = await ledgerWrite(c, userId, async (tx) => {
        if (
          body.action.type === 'mark_spam' &&
          !canRecordSpam(
            await loadTransferCandidates(tx, tenantId, userId),
            calculationOverrides(await listOverrides(tx, tenantId, userId)),
            body.eventId,
            body.action,
          )
        )
          return 'spam_conflict' as const;
        // An undo can refer to a previously matched pair after the ledger changes.
        const exists =
          body.action.type !== 'revoke' &&
          body.action.type !== 'mark_spam' &&
          body.eventId.startsWith('transfer:')
            ? isCurrentLedgerTransfer(
                await loadTransferCandidates(tx, tenantId, userId),
                calculationOverrides(await listOverrides(tx, tenantId, userId)),
                body.eventId,
                body.action.currency,
              )
            : await overrideTargetExists(tx, tenantId, userId, body.eventId);
        if (!exists) return 'no_event' as const;
        return addOverride(tx, {
          tenantId,
          userId,
          eventId: body.eventId,
          author: `key:${keyName}`,
          note: body.note ?? null,
          action: body.action,
        });
      });
      if (result === null) return c.json(noUser, 404);
      if (result === 'spam_conflict')
        return c.json(
          errorBody(
            'spam_conflict',
            'Review the original deposit and its active corrections before marking spam.',
          ),
          422,
        );
      if (result === 'no_event') {
        return c.json(errorBody('unknown_event', `No event "${body.eventId}"`), 422);
      }
      return c.json(result as z.infer<typeof OverrideSchema>, 201);
    },
  );

  // A distinct route keeps older servers from silently stripping the guard.
  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/overrides/matched-transfer',
      security,
      description:
        'Record a spend on the withdrawal or a basis on the deposit of a current pair. Use the transfer ID, reporting currency and ledger and overrides digests from the full report. Refresh after a conflict.',
      request: {
        params: UserIdParams,
        body: { required: true, content: { 'application/json': { schema: MatchedOverrideBody } } },
      },
      responses: {
        201: ok(OverrideSchema, 'Recorded'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
        409: err('Report inputs or match changed, or correction incompatible with this pair'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const { eventId, action, note, match } = c.req.valid('json');
      const { tenantId, keyName } = c.var.caller;
      const result = await ledgerWrite(c, userId, async (tx) => {
        const ledger = await loadLedger(tx, tenantId, userId);
        const overrides = calculationOverrides(await listOverrides(tx, tenantId, userId));
        if (!currentTransferCorrection(ledger, overrides, match, eventId, action, digest))
          return 'match_changed' as const;
        return addOverride(tx, {
          tenantId,
          userId,
          eventId,
          action,
          note: note ?? null,
          author: `key:${keyName}`,
        });
      });
      if (result === null) return c.json(noUser, 404);
      if (result === 'match_changed')
        return c.json(
          errorBody('match_changed', 'Review the current pair before correcting this event.'),
          409,
        );
      return c.json(result as z.infer<typeof OverrideSchema>, 201);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/overrides',
      security,
      description: 'Every override ever recorded for the user, oldest first.',
      request: { params: UserIdParams },
      responses: {
        200: ok(OverrideListSchema, 'Overrides'),
        401: err('Missing or invalid API key'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const { tenantId } = c.var.caller;
      const rows = await tenant(c, async (tx) => {
        if (!(await getUser(tx, tenantId, userId))) return null;
        return listOverrides(tx, tenantId, userId);
      });
      if (!rows) return c.json(noUser, 404);
      return c.json({ data: rows as z.infer<typeof OverrideSchema>[] }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/price-snapshots',
      security,
      description:
        'Save an immutable set of sourced unit prices. Equivalent quote sets return the same ID.',
      middleware: [
        bodyLimit({
          maxSize: MAX_IMPORT_BYTES,
          onError: (c) => c.json(errorBody('too_large', 'Price snapshot exceeds 4 MiB'), 413),
        }),
      ] as const,
      request: {
        params: UserIdParams,
        body: { required: true, content: { 'application/json': { schema: PriceSnapshotBody } } },
      },
      responses: {
        200: ok(PriceSnapshotMeta, 'Already saved'),
        201: ok(PriceSnapshotMeta, 'Created'),
        400: err('Invalid quotes'),
        401: err('Authentication required'),
        404: err('No such user'),
        413: err('Snapshot too large'),
        422: err('Conflicting quotes'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const quotes = normalizeQuotes(c.req.valid('json').quotes);
      if (!quotes)
        return c.json(
          errorBody(
            'conflicting_quotes',
            'The same source supplied different prices for the same asset, currency and instant.',
          ),
          422,
        );
      const id = digest(quotes);
      const saved = await tenant(c, (tx) =>
        savePriceSnapshot(tx, c.var.caller.tenantId, userId, id, quotes),
      );
      if (!saved) return c.json(noUser, 404);
      return c.json(saved.snapshot, saved.created ? 201 : 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/price-snapshots',
      security,
      description: 'List up to 50 saved price snapshots in digest order.',
      request: { params: UserIdParams, query: SnapshotListQuery },
      responses: {
        200: ok(PriceSnapshotPage, 'Price snapshots'),
        400: err('Invalid cursor'),
        401: err('Authentication required'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { cursor } = c.req.valid('query');
      const { tenantId } = c.var.caller;
      const rows = await tenant(c, async (tx) =>
        (await getUser(tx, tenantId, userId))
          ? listPriceSnapshots(tx, tenantId, userId, cursor)
          : null,
      );
      if (!rows) return c.json(noUser, 404);
      const data = rows.slice(0, 50);
      return c.json({ data, nextCursor: rows.length > 50 ? data[49]!.id : null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/price-snapshots/{snapshotId}',
      security,
      description: 'Retrieve the normalized prices used by a calculation.',
      request: { params: PriceSnapshotParams },
      responses: {
        200: ok(PriceSnapshot, 'Saved quotes'),
        400: err('Invalid ID'),
        401: err('Authentication required'),
        404: err('No such snapshot'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, snapshotId } = c.req.valid('param');
      const snapshot = await tenant(c, (tx) =>
        getPriceSnapshot(tx, c.var.caller.tenantId, userId, snapshotId),
      );
      if (!snapshot) return c.json(errorBody('not_found', 'No such price snapshot'), 404);
      return c.json({ ...snapshot, quoteCount: snapshot.quotes.length }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/opening-balances',
      security,
      description:
        'Save an immutable declaration of opening lots for incomplete history. Lot cost basis is the total for the lot in the declared currency.',
      middleware: [
        bodyLimit({
          maxSize: MAX_IMPORT_BYTES,
          onError: (c) => c.json(errorBody('too_large', 'Opening balance exceeds 4 MiB'), 413),
        }),
      ] as const,
      request: {
        params: UserIdParams,
        body: { required: true, content: { 'application/json': { schema: OpeningBalanceBody } } },
      },
      responses: {
        200: ok(OpeningBalanceMeta, 'Already saved'),
        201: ok(OpeningBalanceMeta, 'Created'),
        400: err('Invalid opening balances'),
        401: err('Authentication required'),
        404: err('No such user'),
        413: err('Snapshot too large'),
        422: err('Invalid declaration'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { currency, positions } = c.req.valid('json');
      const normalized = normalizeOpeningBalances(positions);
      if ('error' in normalized)
        return c.json(errorBody('invalid_opening_balance', normalized.error), 422);
      const id = digest({ currency, positions: normalized.positions });
      const saved = await tenant(c, (tx) =>
        saveOpeningBalance(tx, c.var.caller.tenantId, userId, id, currency, normalized.positions),
      );
      if (!saved) return c.json(noUser, 404);
      return c.json(saved.snapshot, saved.created ? 201 : 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/opening-balances',
      security,
      description: 'List up to 50 saved opening declarations in digest order.',
      request: { params: UserIdParams, query: SnapshotListQuery },
      responses: {
        200: ok(OpeningBalancePage, 'Opening declarations'),
        400: err('Invalid cursor'),
        401: err('Authentication required'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { cursor } = c.req.valid('query');
      const { tenantId } = c.var.caller;
      const rows = await tenant(c, async (tx) =>
        (await getUser(tx, tenantId, userId))
          ? listOpeningBalances(tx, tenantId, userId, cursor)
          : null,
      );
      if (!rows) return c.json(noUser, 404);
      const data = rows.slice(0, 50);
      return c.json({ data, nextCursor: rows.length > 50 ? data[49]!.id : null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/opening-balances/{balanceId}',
      security,
      description: 'Retrieve the declared opening lots and basis currency.',
      request: { params: OpeningBalanceParams },
      responses: {
        200: ok(OpeningBalance, 'Saved opening lots'),
        400: err('Invalid ID'),
        401: err('Authentication required'),
        404: err('No such snapshot'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, balanceId } = c.req.valid('param');
      const snapshot = await tenant(c, (tx) =>
        getOpeningBalance(tx, c.var.caller.tenantId, userId, balanceId),
      );
      if (!snapshot) return c.json(errorBody('not_found', 'No such opening balance'), 404);
      return c.json({ ...snapshot, positionCount: snapshot.positions.length }, 200);
    },
  );

  // --- Calculations -----------------------------------------------------------------------
  async function prepareCalculation(
    c: Context<Env>,
    userId: string,
    body: z.infer<typeof PreviewBody>,
    cutoff?: number,
  ) {
    const { tenantId } = c.var.caller;
    if (body.unreportedSales) {
      c.header('Cache-Control', 'private, no-store');
      if (body.jurisdiction !== 'us' || body.taxYear !== 2025)
        return c.json(
          errorBody('worksheet_scope', 'This worksheet requires a 2025 US calculation.'),
          422,
        );
    }
    if (body.brokerStatementId && body.jurisdiction !== 'us')
      return c.json(
        errorBody('statement_scope', 'Broker statements require a US calculation'),
        422,
      );
    const data = await withTenant(
      database,
      tenantId,
      async (tx) => {
        if (!(await getUser(tx, tenantId, userId))) return null;
        const statement = body.brokerStatementId
          ? await getBrokerStatement(tx, tenantId, userId, body.brokerStatementId)
          : undefined;
        if (body.brokerStatementId && !statement) return { error: 'missing_statement' } as const;
        if (statement && statement.taxYear !== body.taxYear)
          return { error: 'statement_year' } as const;
        const openingBalance = body.openingBalanceId
          ? await getOpeningBalance(tx, tenantId, userId, body.openingBalanceId)
          : undefined;
        if (body.openingBalanceId && !openingBalance)
          return { error: 'missing_opening_balance' } as const;
        if (
          openingBalance &&
          openingBalance.currency !== getRulePack(body.jurisdiction).reportingCurrency
        )
          return { error: 'basis_currency' } as const;
        const priceSnapshot = body.priceSnapshotId
          ? await getPriceSnapshot(tx, tenantId, userId, body.priceSnapshotId)
          : undefined;
        if (body.priceSnapshotId && !priceSnapshot) return { error: 'missing_prices' } as const;
        return {
          openingBalance,
          prices: priceSnapshot?.quotes ?? [],
          statement,
          snapshots: body.unreportedSales
            ? await brokerStatementsForWorksheet(
                tx,
                tenantId,
                userId,
                body.unreportedSales.accountName,
                body.taxYear,
              )
            : [],
          ledger: await loadLedgerWithImports(tx, tenantId, userId),
          overrides: await listOverrides(tx, tenantId, userId),
        };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
    if (!data) return c.json(noUser, 404);

    if (data.error === 'missing_opening_balance')
      return c.json(errorBody('not_found', 'No such opening balance'), 404);
    if (data.error === 'basis_currency')
      return c.json(
        errorBody('basis_currency', 'Use opening lots declared in the report currency.'),
        422,
      );
    if (data.error === 'missing_prices')
      return c.json(errorBody('not_found', 'No such price snapshot'), 404);
    if (data.error === 'missing_statement')
      return c.json(errorBody('not_found', 'No such statement'), 404);
    if (data.error === 'statement_year')
      return c.json(
        errorBody('statement_scope', 'Use the tax year of the selected statement'),
        422,
      );
    const throughCutoff = (timestamp: string) =>
      cutoff === undefined || Date.parse(timestamp) <= cutoff;
    const ledger = data.ledger
      .map((row) => row.event)
      .filter((event) => throughCutoff(event.timestamp));
    const overrides = calculationOverrides(data.overrides);
    const rulePack = getRulePack(body.jurisdiction);
    const matched = matchLedgerTransfers(ledger, overrides, rulePack.reportingCurrency);
    const input: CalculationInput = {
      rulePack,
      taxYear: body.taxYear,
      events: matched.events,
      matchedSources: matched.matchedSources,
      prices: data.prices.filter((quote) => throughCutoff(quote.timestamp)),
      openingPositions:
        data.openingBalance?.positions
          .filter((position) => throughCutoff(position.asOf))
          .map((p) => ({
            ...p,
            reason: 'opening_balance' as const,
          })) ?? [],
      overrides,
      ...(body.specificIdentifications
        ? { specificIdentifications: body.specificIdentifications }
        : {}),
      ...(body.methods ? { methods: compact(body.methods) } : {}),
      ...(body.timeZone ? { timeZone: body.timeZone } : {}),
    };
    return { data, input, matched, ledger, overrides };
  }

  async function computeReport(
    c: Context<Env>,
    userId: string,
    body: z.infer<typeof PreviewBody>,
    captureSources = false,
  ) {
    const prepared = await prepareCalculation(c, userId, body);
    if (!('input' in prepared)) return prepared;
    const { data, input, matched, ledger, overrides } = prepared;
    const { tenantId } = c.var.caller;
    try {
      const result = calculate(input);
      const report = { ...result, transferMatches: reportTransferMatches(matched.matches, result) };
      let unreportedSalesWorksheetResult: ReturnType<typeof unreportedSalesWorksheet> | undefined;
      if (body.unreportedSales) {
        if (body.unreportedSales.replacements?.some((r) => r.previousId === body.brokerStatementId))
          throw new WorksheetInputError('Select the current statement to include both worksheets.');
        unreportedSalesWorksheetResult = unreportedSalesWorksheet(
          result,
          { tenantId, userId },
          body.unreportedSales,
          data.snapshots,
        );
      }
      const reconciliation = data.statement
        ? {
            statementId: data.statement.id,
            statementSha256: data.statement.sha256,
            ...reconcileBrokerStatement(result, data.statement.accountName, data.statement.lines),
          }
        : undefined;
      c.header('Cache-Control', 'private, no-store');
      const history = reportCorrectionHistory(overrides, matched.events, result, ledger);
      const correctionSources = collectReferencedSources(
        data.ledger,
        new Set(history.correctionHistory?.map((entry) => entry.eventId)),
        report.transferMatches,
      );
      const correctionSourceEventIds = Object.keys(correctionSources);
      const payload = {
        ...report,
        ...reportMatchedSourceCorrections(result, matched.matches),
        ...history,
        ...(correctionSourceEventIds.length && { correctionSourceEventIds }),
        ...(reconciliation && { reconciliation }),
        ...(unreportedSalesWorksheetResult && {
          unreportedSalesWorksheet: unreportedSalesWorksheetResult,
        }),
      };
      const brokerEvidence = {
        selected: data.statement ? { id: data.statement.id, sha256: data.statement.sha256 } : null,
        snapshots: data.snapshots.map(({ id, sha256 }) => ({ id, sha256 })),
        review: body.unreportedSales
          ? {
              accountName: body.unreportedSales.accountName,
              replacements: [...(body.unreportedSales.replacements ?? [])].sort((a, b) =>
                a.previousId.localeCompare(b.previousId, 'en'),
              ),
              confirmed: [...(body.unreportedSales.confirmed ?? [])].sort((a, b) =>
                a.reviewKey.localeCompare(b.reviewKey, 'en'),
              ),
            }
          : null,
      };
      const sealed = sealReport(payload, {
        ledger,
        overrides,
        prices: input.prices ?? [],
        openingPositions: data.openingBalance
          ? { currency: data.openingBalance.currency, positions: data.openingBalance.positions }
          : [],
        settings: {
          engineVersion: result.engineVersion,
          rulePack: result.rulePack,
          taxYear: result.taxYear,
          timeZone: result.timeZone,
          methods: input.methods ?? {},
          ...(result.specificIdentifications
            ? { specificIdentifications: result.specificIdentifications }
            : {}),
          reportingCurrency: result.reportingCurrency,
        },
        brokerEvidence,
      });
      return {
        report: sealed,
        sourceRefs: captureSources
          ? {
              ...collectSavedSources(data.ledger, result, report.transferMatches),
              ...correctionSources,
            }
          : null,
      };
    } catch (e) {
      if (e instanceof IdentificationError)
        return c.json(errorBody('invalid_lot_identification', e.message), 422);
      if (e instanceof WorksheetInputError)
        return c.json(errorBody('worksheet_review', e.message), 422);
      if (e instanceof UnsupportedTaxYearError) {
        return c.json(errorBody('unsupported_tax_year', e.message), 422);
      }
      throw e;
    }
  }

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/preview-disposal',
      security,
      description:
        'Preview a hypothetical crypto sale for fiat. Supply total gross proceeds and an optional fiat selling fee in the reporting currency. Only ledger activity, opening positions and quotes through asOf are used. Optional specificIdentifications must refer to existing sales or swaps through that instant. A missing or later selection rejects the whole preview. The projection writes no event or report.',
      request: {
        params: UserIdParams,
        body: {
          required: true,
          content: {
            'application/json': {
              schema: DisposalPreviewBody,
              examples: {
                usFifo: {
                  summary: 'US FIFO sale with a USD selling fee',
                  value: {
                    jurisdiction: 'us',
                    methods: { default: 'FIFO' },
                    accountId: 'wallet',
                    asset: 'BTC',
                    quantity: '0.25',
                    proceeds: '250',
                    currency: 'USD',
                    sellingFee: '2.50',
                    asOf: '2025-06-01T12:00:00Z',
                  },
                },
                jpMovingAverage: {
                  summary: 'Japanese moving-average sale in JPY',
                  value: {
                    jurisdiction: 'jp',
                    methods: { default: 'MOVING_AVERAGE' },
                    accountId: 'wallet',
                    asset: 'ETH',
                    quantity: '0.5',
                    proceeds: '30000',
                    currency: 'JPY',
                    asOf: '2025-06-01T21:00:00+09:00',
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        200: ok(DisposalPreviewResult, 'Provisional sale, lot allocations and calculation issues'),
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('Unknown user or snapshot'),
        422: err('Unsupported year, incompatible currency or invalid earlier lot choices'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const body = c.req.valid('json');
      const pack = getRulePack(body.jurisdiction);
      if (body.currency !== pack.reportingCurrency)
        return c.json(
          errorBody('preview_currency', 'Supply proceeds in the jurisdiction reporting currency'),
          422,
        );
      const timeZone =
        pack.timeZoneFromUser && body.timeZone ? body.timeZone : pack.defaultTimeZone;
      const prepared = await prepareCalculation(
        c,
        c.req.valid('param').userId,
        { ...body, taxYear: localDate(body.asOf, timeZone).year },
        Date.parse(body.asOf),
      );
      if (!('input' in prepared)) return prepared;
      try {
        return c.json(previewDisposal(prepared.input, body, prepared.matched.matches), 200);
      } catch (e) {
        if (e instanceof IdentificationError)
          return c.json(errorBody('invalid_lot_identification', e.message), 422);
        if (e instanceof UnsupportedTaxYearError)
          return c.json(errorBody('unsupported_tax_year', e.message), 422);
        throw e;
      }
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/calculations',
      security,
      description:
        'Computes a tax year from the stored ledger and overrides: transfers are matched, then ' +
        'the engine runs. Supply openingBalanceId for declared opening lots and priceSnapshotId for saved quotes. Supply brokerStatementId to compare a saved statement to this US calculation. Supply unreportedSales to review disposals for 2025 boxes I and L across saved account statements. Supply archiveReportId to preserve a server-generated copy that matches the report you reviewed.',
      request: {
        params: UserIdParams,
        body: { content: { 'application/json': { schema: CalculateBody } } },
      },
      responses: {
        200: ok(CalculationSchema, 'The calculation'),
        409: err('The current calculation differs from the requested report ID'),
        400: err('Invalid request'),
        401: err('Missing or invalid API key'),
        404: err('No such user, statement, price snapshot or opening balance'),
        422: err(
          'Unsupported year, invalid lot identification, incompatible opening balance currency or broker statement scope',
        ),
      },
    }),
    async (c) => {
      const { userId } = c.req.valid('param');
      const body = c.req.valid('json');
      const { tenantId } = c.var.caller;
      const computed = await computeReport(c, userId, body, !!body.archiveReportId);
      if (!('report' in computed)) return computed;
      const sealed = computed.report;
      if (body.archiveReportId) {
        if (body.archiveReportId !== sealed.provenance.reportId)
          return c.json(
            errorBody(
              'report_changed',
              'The calculation has changed. Review the current report before saving.',
            ),
            409,
          );
        const saved = await tenant(c, (tx) =>
          saveCalculation(tx, {
            tenantId,
            userId,
            id: sealed.provenance.reportId,
            jurisdiction: body.jurisdiction,
            taxYear: sealed.taxYear,
            reportJson: JSON.stringify(sealed),
            sourceRefs: computed.sourceRefs,
          }),
        );
        if (!saved) return c.json(noUser, 404);
        c.header(
          'Content-Location',
          `/v1/users/${userId}/calculations/${sealed.provenance.reportId}`,
        );
      }
      return c.json(sealed, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/v1/users/{userId}/calculations/{reportId}/preview',
      security,
      description:
        'Preview a fresh calculation against a saved report for the same tax year and jurisdiction. Supply the returned after ID for subsequent pages or use download=1 with that ID and no offset for the complete preview attachment. Reading a preview never archives a report.',
      request: {
        params: SavedCalculationParams,
        query: PreviewQuery,
        body: { content: { 'application/json': { schema: PreviewBody } } },
      },
      responses: {
        200: ok(ReportComparison, 'Verified comparison with the current calculation'),
        400: err('Invalid preview inputs or pagination'),
        401: err('Authentication required'),
        404: err('No such saved report or selected calculation input'),
        409: err('Calculation changed or archived report failed verification'),
        422: err('Incompatible report settings or calculation inputs'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, reportId } = c.req.valid('param');
      const { after, offset, download } = c.req.valid('query');
      const body = c.req.valid('json');
      const saved = await tenant(c, (tx) =>
        getSavedCalculation(tx, c.var.caller.tenantId, userId, reportId),
      );
      if (!saved) return c.json(errorBody('not_found', 'No such saved report'), 404);
      if (body.taxYear !== saved.taxYear || body.jurisdiction !== saved.jurisdiction)
        return c.json(
          errorBody(
            'preview_scope',
            'Select the same tax year and jurisdiction as the saved report.',
          ),
          422,
        );
      const computed = await computeReport(c, userId, body);
      if (!('report' in computed)) return computed;
      const current = computed.report.provenance.reportId;
      if (after && after !== current)
        return c.json(
          errorBody('report_changed', 'The calculation has changed. Restart the preview.'),
          409,
        );
      try {
        const result = compareSavedReports(
          JSON.parse(saved.reportJson),
          computed.report,
          { before: reportId, after: current },
          download ? null : Number(offset ?? 0),
        );
        if (download)
          c.header(
            'Content-Disposition',
            `attachment; filename="svdt-preview-${reportId}-${current}.json"`,
          );
        return c.json(result, 200);
      } catch {
        return c.json(
          errorBody('invalid_saved_calculation', 'A saved calculation failed verification'),
          409,
        );
      }
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/calculations',
      security,
      description:
        'Filter saved calculations by jurisdiction and tax year. Page by report ID or first save time. Time zones come from the archived reports, when available.',
      request: { params: UserIdParams, query: SavedCalculationListQuery },
      responses: {
        200: ok(SavedCalculationPage, 'Saved report metadata'),
        400: err('Invalid cursor, baseline report ID, jurisdiction, tax year or order'),
        401: err('Authentication required'),
        404: err('No such user'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId } = c.req.valid('param');
      const { cursor, baseline, jurisdiction, taxYear, order } = c.req.valid('query');
      const filters = {
        ...(jurisdiction && { jurisdiction }),
        ...(taxYear && { taxYear: Number(taxYear) }),
        ...(order && { order }),
      };
      const { tenantId } = c.var.caller;
      const page = await tenant(c, async (tx) => {
        if (!(await getUser(tx, tenantId, userId))) return null;
        const rows = await listSavedCalculations(tx, tenantId, userId, cursor, filters);
        const serialize = ({ timeZone, ...row }: (typeof rows)[number]) => ({
          ...row,
          savedAt: row.savedAt.toISOString(),
          ...(timeZone && timeZone.length <= 128 && isTimeZone(timeZone) ? { timeZone } : {}),
        });
        const previousCursor =
          cursor && rows.length > 0
            ? await previousSavedCalculationCursor(tx, tenantId, userId, cursor, filters)
            : undefined;
        const data = rows.slice(0, 50).map(serialize);
        const result = {
          data,
          nextCursor: rows.length > 50 ? data[49]!.id : null,
          ...(previousCursor && { previousCursor }),
          ...((jurisdiction || taxYear || order) && { filters }),
        };
        if (!baseline) return result;
        const selected =
          rows.find((row) => row.id === baseline) ??
          (await getSavedCalculationMeta(tx, tenantId, userId, baseline));
        return { ...result, baseline: selected ? serialize(selected) : null };
      });
      if (!page) return c.json(noUser, 404);
      return c.json(page, 200);
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/calculations/{reportId}',
      security,
      description:
        'Retrieve the original calculation JSON. With verify=1, check its saved ID and output hash before returning the original bytes and Content-Location.',
      request: { params: SavedCalculationParams, query: SavedCalculationQuery },
      responses: {
        200: ok(CalculationSchema, 'Saved calculation'),
        409: err('Saved calculation failed verification'),
        400: err('Invalid report ID'),
        401: err('Authentication required'),
        404: err('No such saved report'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, reportId } = c.req.valid('param');
      const row = await tenant(c, (tx) =>
        getSavedCalculation(tx, c.var.caller.tenantId, userId, reportId),
      );
      if (!row) return c.json(errorBody('not_found', 'No such saved report'), 404);
      if (c.req.valid('query').verify) {
        try {
          verifyReport(JSON.parse(row.reportJson), reportId);
        } catch {
          return c.json(
            errorBody('invalid_saved_calculation', 'A saved calculation failed verification'),
            409,
          );
        }
        c.header('Content-Location', `/v1/users/${userId}/calculations/${reportId}`);
      }
      // This is already a serialized calculation. Preserve the bytes emitted by its writer.
      return c.newResponse(row.reportJson, 200, {
        'Content-Type': 'application/json',
      }) as ReturnType<typeof c.json<z.infer<typeof CalculationSchema>, 200>>;
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/calculations/{reportId}/explain',
      security,
      description:
        'Trace a saved disposal, Form 8949 line or part total, US holding-period total, US ordinary income, Japanese disposal, income or expense total, income, expense, or lot amount to its recorded evidence. The JSON Pointer uses zero-based array indices. For open lots, /lots/0/yearEnd/quantity and /lots/0/yearEnd/costBasis select the remaining amounts. The report is verified before its figures are returned.',
      request: { params: SavedCalculationParams, query: ExplainFigureQuery },
      responses: {
        200: ok(
          z.union([
            FigureExplanation,
            FormTotalExplanation,
            JapaneseTotalExplanation,
            UsOrdinaryIncomeExplanation,
            UsTermTotalExplanation,
          ]),
          'Saved figure, lot history, source transactions and rule citations',
        ),
        400: err('Invalid report ID or unsupported figure path'),
        401: err('Authentication required'),
        404: err('No such saved report or figure'),
        409: err('Saved calculation failed verification or could not be read'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, reportId } = c.req.valid('param');
      const { path, offset } = c.req.valid('query');
      const saved = await tenant(c, (tx) =>
        getSavedCalculationEvidence(tx, c.var.caller.tenantId, userId, reportId),
      );
      if (!saved) return c.json(errorBody('not_found', 'No such saved report'), 404);
      try {
        const explanation = explainSavedFigure(
          JSON.parse(saved.reportJson),
          reportId,
          userId,
          path,
          saved.sourceRefs,
          Number(offset ?? 0),
        );
        if (!explanation)
          return c.json(errorBody('not_found', 'No such figure in the saved report'), 404);
        return c.json(explanation, 200);
      } catch {
        return c.json(
          errorBody(
            'invalid_saved_calculation',
            'The saved calculation could not be verified or read',
          ),
          409,
        );
      }
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/calculations/{reportId}/sources',
      security,
      description:
        'Read the original CSV rows for an event referenced by a saved figure or an in-year correction, using the import recorded when the archive was first saved.',
      request: { params: SavedCalculationParams, query: SavedSourceQuery },
      responses: {
        200: ok(SavedSourceRows, 'Source rows at archive time'),
        400: err('Invalid request'),
        401: err('Authentication required'),
        404: err('No archived source for this event'),
        409: err('Unreadable archive or source'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, reportId } = c.req.valid('param');
      const { eventId } = c.req.valid('query');
      const { tenantId } = c.var.caller;
      const saved = await tenant(c, (tx) =>
        getSavedCalculationEvidence(tx, tenantId, userId, reportId),
      );
      if (!saved) return c.json(errorBody('not_found', 'No such saved report'), 404);
      try {
        verifyReport(JSON.parse(saved.reportJson), reportId);
      } catch {
        return c.json(
          errorBody(
            'invalid_saved_calculation',
            'The saved calculation could not be verified or read',
          ),
          409,
        );
      }
      if (!saved.sourceRefs || !Object.hasOwn(saved.sourceRefs, eventId))
        return c.json(errorBody('not_found', 'No archived source for this event'), 404);
      const reference = saved.sourceRefs[eventId]!;
      const source = await tenant(c, (tx) =>
        getImportSource(tx, tenantId, userId, reference.importId),
      );
      const valid = source && hash('sha256', source.content) === source.sha256;
      const rows = valid && readSourceRows(source.content, source.importerId, reference.sourceRef);
      if (!source || !rows)
        return c.json(
          errorBody('invalid_saved_source', 'The archived source rows could not be read'),
          409,
        );
      return c.json(
        {
          eventId,
          importId: reference.importId,
          importerId: source.importerId,
          filename: source.filename,
          sha256: source.sha256,
          sourceRows: rows,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/v1/users/{userId}/calculations/{reportId}/compare',
      security,
      description:
        'Verify two saved reports and compare their input fingerprints and output values. Changes are paged in JSON Pointer traversal order. Pass download=1 without an offset to download every change in one JSON attachment.',
      request: { params: SavedCalculationParams, query: CompareReportsQuery },
      responses: {
        200: ok(ReportComparison, 'Verified comparison page or complete JSON attachment'),
        400: err('Invalid report ID or offset'),
        401: err('Authentication required'),
        404: err('No such saved report'),
        409: err('Saved calculation failed verification'),
      },
    }),
    async (c) => {
      c.header('Cache-Control', 'private, no-store');
      const { userId, reportId } = c.req.valid('param');
      const { after, offset, download } = c.req.valid('query');
      const tenantId = c.var.caller.tenantId;
      const pair = await tenant(c, async (tx) => {
        const before = await getSavedCalculation(tx, tenantId, userId, reportId);
        const next =
          after === reportId ? before : await getSavedCalculation(tx, tenantId, userId, after);
        return before && next ? ([before, next] as const) : null;
      });
      if (!pair) return c.json(errorBody('not_found', 'No such saved report'), 404);
      try {
        const result = compareSavedReports(
          JSON.parse(pair[0].reportJson),
          JSON.parse(pair[1].reportJson),
          { before: reportId, after },
          download ? null : Number(offset ?? 0),
        );
        if (download)
          c.header(
            'Content-Disposition',
            `attachment; filename="svdt-comparison-${reportId}-${after}.json"`,
          );
        return c.json(result, 200);
      } catch {
        return c.json(
          errorBody('invalid_saved_calculation', 'A saved calculation failed verification'),
          409,
        );
      }
    },
  );

  return app;
}

const noUser = errorBody('not_found', 'No such user');

function auth(database: Database) {
  return async (c: Context<Env>, next: () => Promise<void>) => {
    const header = c.req.header('authorization') ?? '';
    const key = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const caller = key ? await withoutTenant(database, (tx) => authenticate(tx, key)) : null;
    if (!caller) return c.json(errorBody('unauthorized', 'Missing or invalid API key'), 401);
    c.set('caller', caller);
    await next();
  };
}

function encodeCursor(row: { occurredAt: string; id: string }): string {
  return Buffer.from(JSON.stringify([row.occurredAt, row.id])).toString('base64url');
}

function decodeCursor(cursor: string): { occurredAt: string; id: string } | undefined {
  try {
    const [occurredAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [
      unknown,
      unknown,
    ];
    if (typeof occurredAt !== 'string' || typeof id !== 'string') return undefined;
    if (Number.isNaN(Date.parse(occurredAt))) return undefined;
    return { occurredAt, id };
  } catch {
    return undefined;
  }
}

/** Drops undefined keys (the engine's input types use exact optional properties). */
function compact<T extends object>(o: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never;
}
