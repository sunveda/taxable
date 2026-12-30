import { createRoute, z } from '@hono/zod-openapi';
import {
  getUser,
  listEvents,
  listImports,
  listOverrides,
  withTenant,
  type Database,
} from '@svdt/db';
import { validLedgerPeriod, type LedgerEventFilters } from '@svdt/domain';
import {
  ledgerExportEvents,
  ledgerExportFormat,
  ledgerSelectionFormat,
  writeLedgerSelection,
  writeLedgerCsv,
} from '@svdt/importers';
import {
  decimal,
  instant,
  ErrorSchema,
  LedgerSelectionFields,
  ImportListSchema,
  OverrideActionSchema,
  OverrideSchema,
  UserIdParams,
} from './schemas';

const value = z.object({ amount: decimal, currency: z.string() }).openapi('LedgerValue');
const amount = z
  .object({ asset: z.string(), quantity: decimal, value: value.optional() })
  .openapi('LedgerAmount');
const base = z.object({ id: z.string(), timestamp: instant, sourceRef: z.string().optional() });
const account = base.extend({ accountId: z.string() });
const event = z
  .discriminatedUnion('kind', [
    account.extend({
      kind: z.literal('trade'),
      sent: amount,
      received: amount,
      fee: amount.optional(),
    }),
    base.extend({
      kind: z.literal('transfer'),
      fromAccountId: z.string(),
      toAccountId: z.string(),
      asset: z.string(),
      quantity: decimal,
      fee: amount.optional(),
    }),
    account.extend({
      kind: z.literal('income'),
      incomeType: z.enum(['staking', 'mining', 'airdrop', 'interest', 'hard_fork', 'other']),
      received: amount,
    }),
    account.extend({ kind: z.literal('fee'), fee: amount }),
    account.extend({
      kind: z.literal('external_deposit'),
      received: amount,
      costBasis: value.optional(),
      acquiredAt: instant.optional(),
    }),
    account.extend({ kind: z.literal('external_withdrawal'), sent: amount }),
  ])
  .openapi('NormalizedLedgerEvent');

export const LedgerExport = z
  .object({
    format: z.literal(ledgerExportFormat),
    events: z.array(
      z.object({
        id: z.string(),
        accountName: z.string(),
        importId: z.string(),
        importerId: z.string(),
        occurredAt: instant,
        event,
      }),
    ),
    imports: z.array(
      ImportListSchema.shape.data.element
        .omit({ upserted: true, writeDetails: true, hasConflictReport: true, sha256: true })
        .extend({ id: z.string() }),
    ),
    overrides: z.array(
      OverrideSchema.extend({
        id: z.string(),
        action: OverrideActionSchema.or(
          z.object({ type: z.literal('revoke'), overrideId: z.string() }),
        ),
      }),
    ),
  })
  .openapi('LedgerExport');

const error = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } },
});
export const ledgerExportRoute = createRoute({
  method: 'get',
  path: '/v1/users/{userId}/ledger-export',
  security: [{ ApiKey: [] }],
  description:
    'Download all normalized transactions across accounts and years. JSON includes source import metadata and the ordered correction history. CSV contains one row per stored event.',
  request: {
    params: UserIdParams,
    query: z.object({ format: z.enum(['json', 'csv']).default('json') }),
  },
  responses: {
    200: {
      description: 'Complete ledger attachment',
      content: { 'application/json': { schema: LedgerExport }, 'text/csv': { schema: z.string() } },
    },
    400: error('Invalid request'),
    401: error('Missing or invalid API key'),
    404: error('No such user'),
  },
});

export const selectionExportRoute = createRoute({
  method: 'get',
  path: '/v1/users/{userId}/ledger-export/selection',
  security: [{ ApiKey: [] }],
  description:
    'Download all matching normalized transactions in ledger order. Filter by exact event ID, import ID, source account, transaction wallet, asset ID, event kind, reporting year cutoff or inclusive year range, or any combination. JSON identifies the selection and includes references to the original imports.',
  request: {
    params: UserIdParams,
    query: LedgerSelectionFields.extend({ format: z.enum(['json', 'csv']).default('json') })
      .refine(
        validLedgerPeriod,
        'Supply throughYear and timeZone together. Optional fromYear must not exceed throughYear.',
      )
      .refine(
        ({ eventId, importId, account, wallet, asset, kind, throughYear }) =>
          !!(eventId || importId || account || wallet || asset || kind || throughYear),
        'Select an event ID, import ID, source account, wallet, asset ID, event kind, or reporting year cutoff.',
      ),
  },
  responses: {
    200: {
      description: 'Matching transaction attachment',
      content: {
        'application/json': {
          schema: z.object({
            format: z.literal(ledgerSelectionFormat),
            filters: LedgerSelectionFields.refine(validLedgerPeriod),
            events: LedgerExport.shape.events,
          }),
        },
        'text/csv': { schema: z.string() },
      },
    },
    400: error('Invalid selection'),
    401: error('Missing or invalid API key'),
    404: error('No such user'),
  },
});

export async function exportLedger(
  database: Database,
  tenantId: string,
  userId: string,
  format: 'json' | 'csv',
  filters?: LedgerEventFilters,
) {
  return withTenant(
    database,
    tenantId,
    async (tx) => {
      if (!(await getUser(tx, tenantId, userId))) return null;
      const events = await listEvents(tx, tenantId, userId, filters ?? {});
      if (format === 'csv') return writeLedgerCsv(events);
      if (filters) return writeLedgerSelection(events, filters);
      const imports = (await listImports(tx, tenantId, userId)).map(
        ({
          upserted: _upserted,
          writeDetails: _writeDetails,
          hasConflictReport: _hasConflictReport,
          sha256: _sha256,
          ...archiveReceipt
        }) => archiveReceipt,
      );
      const overrides = await listOverrides(tx, tenantId, userId);
      return JSON.stringify({
        format: ledgerExportFormat,
        events: ledgerExportEvents(events),
        imports,
        overrides,
      });
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
