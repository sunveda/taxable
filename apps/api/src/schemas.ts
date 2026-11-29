import { contractAssetId, incomeTypes } from '@svdt/domain';
import { z } from '@hono/zod-openapi';

/** Request/response schemas. The OpenAPI 3.1 document is generated from these (ADR-0011). */

const decimal = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'a non-negative decimal string, e.g. "1234.56"')
  .openapi({ example: '1234.56' });
const instant = z.iso.datetime({ offset: true }).openapi({ example: '2025-03-01T12:00:00Z' });

export const OkSchema = z.object({ ok: z.literal(true) }).openapi('Ok');

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'not_found' }),
      message: z.string(),
      line: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Starting line of the affected CSV record'),
    }),
  })
  .openapi('Error');

export const UserIdParams = z.object({
  userId: z.uuid().openapi({ param: { name: 'userId', in: 'path' } }),
});

export const UserSchema = z
  .object({
    id: z.uuid(),
    externalRef: z.string().nullable(),
    createdAt: z.string(),
  })
  .openapi('User');

export const CreateUserBody = z
  .object({
    externalRef: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .openapi({ description: "The partner's own id for this user." }),
  })
  .openapi('CreateUser');

export const ImportQuery = z.object({
  account: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .openapi({
      param: { name: 'account', in: 'query' },
      description: "The user's name for the account the file came from, e.g. `coinbase`.",
      example: 'coinbase',
    }),
  importerId: z
    .string()
    .optional()
    .openapi({ param: { name: 'importerId', in: 'query' }, description: 'Skip format detection.' }),
  filename: z
    .string()
    .max(255)
    .optional()
    .openapi({ param: { name: 'filename', in: 'query' } }),
});

const WarningSchema = z.object({
  line: z.number().int().nullable(),
  code: z.string(),
  message: z.string(),
  messageJa: z.string().optional(),
  eventId: z.string().optional(),
});

export const ImportIdParams = UserIdParams.extend({
  importId: z.uuid().openapi({ param: { name: 'importId', in: 'path' } }),
});
export const ImportPageQuery = z.object({
  offset: z.coerce.number().int().min(0).max(1_000_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const WarningPageSchema = z
  .object({
    accountName: z.string(),
    filename: z.string().nullable(),
    total: z.number().int(),
    data: z.array(WarningSchema),
  })
  .openapi('ImportWarningPage');

const ImportConflictSchema = z.object({
  eventId: z.string(),
  reason: z.enum(['duplicate_in_file', 'other_account']),
  sourceRef: z.string().optional(),
});

export const ConflictPageSchema = z
  .object({
    accountName: z.string(),
    filename: z.string().nullable(),
    total: z.number().int(),
    data: z.array(ImportConflictSchema),
  })
  .openapi('ImportConflictPage');

export const ImportSchema = z
  .object({
    importId: z.uuid(),
    sha256: z.string(),
    importer: z.object({
      id: z.string(),
      name: z.string(),
      status: z.enum(['verified', 'unverified']),
    }),
    encoding: z.string(),
    stats: z.object({ rows: z.number(), imported: z.number(), skipped: z.number() }),
    warnings: z.array(WarningSchema),
    upserted: z.number().int(),
    conflicts: z.array(z.string()).openapi({
      description: 'IDs of ledger events skipped during saving, one per rejected occurrence.',
    }),
    conflictDetails: z.array(ImportConflictSchema),
  })
  .openapi('Import');

export const ImportListSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.uuid(),
        accountName: z.string(),
        filename: z.string().nullable(),
        importerId: z.string(),
        stats: z.object({ rows: z.number(), imported: z.number(), skipped: z.number() }),
        warningCount: z.number().int(),
        upserted: z.number().int().nullable(),
        conflictCount: z.number().int().nullable(),
        createdAt: z.string(),
      }),
    ),
  })
  .openapi('ImportList');

export const EventsQuery = z.object({
  eventId: z.string().min(1).optional().openapi({ description: 'Exact stored ledger event ID.' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(100)
    .openapi({ param: { name: 'limit', in: 'query' } }),
  cursor: z
    .string()
    .optional()
    .openapi({ param: { name: 'cursor', in: 'query' } }),
});

export const EventPageSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        accountName: z.string(),
        occurredAt: z.string(),
        importerId: z.string(),
        filename: z.string().nullable(),
        event: z.record(z.string(), z.unknown()).openapi({ description: 'A LedgerEvent.' }),
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi('EventPage');

const contractId = z
  .string()
  .max(120)
  .refine((id) => contractAssetId(id) !== null, {
    message: 'Expected a chain-qualified EVM token contract or Solana mint',
  });
export const ReceiptTokenRulesSchema = z.record(z.string(), z.enum(['allow', 'deny']));
export const ReceiptTokenHistorySchema = z.object({
  data: z.array(
    z.object({
      asset: z.string(),
      rule: z.enum(['allow', 'deny']).nullable(),
      author: z.string(),
      createdAt: z.string(),
    }),
  ),
});
export const ChangeReceiptTokenRule = z.object({
  asset: contractId,
  rule: z.enum(['allow', 'deny']).nullable(),
});

/** Mirrors `OverrideAction` in @svdt/tax-engine. */
export const OverrideActionSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('set_unit_price'), asset: z.string().min(1), unitPrice: decimal }),
    z.object({
      type: z.literal('set_cost_basis'),
      costBasis: decimal,
      acquiredAt: instant.optional(),
    }),
    z.object({
      type: z.literal('classify_withdrawal'),
      as: z.enum(['own_wallet', 'spent']),
      proceeds: decimal.optional(),
    }),
    z.object({ type: z.literal('include_token_receipt'), asset: contractId }),
    z.object({ type: z.literal('exclude_spam_receipt'), asset: z.string().min(1) }),
    z.object({ type: z.literal('classify_deposit_income'), incomeType: z.enum(incomeTypes) }),
    z.object({ type: z.literal('revoke'), overrideId: z.uuid() }),
  ])
  .openapi('OverrideAction');

export const CreateOverrideBody = z
  .object({
    eventId: z.string().min(1),
    action: OverrideActionSchema,
    note: z.string().max(2000).optional(),
  })
  .openapi('CreateOverride');

export const OverrideSchema = z
  .object({
    id: z.uuid(),
    eventId: z.string(),
    author: z.string(),
    note: z.string().nullable(),
    action: OverrideActionSchema,
    createdAt: z.string(),
  })
  .openapi('Override');

export const OverrideListSchema = z.object({ data: z.array(OverrideSchema) });

const methodEnum = z.enum(['FIFO', 'LIFO', 'HIFO', 'MOVING_AVERAGE', 'TOTAL_AVERAGE']);

/** True when the runtime knows `tz` as an IANA time zone (the engine formats dates with it). */
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const CalculateBody = z
  .object({
    jurisdiction: z.enum(['us', 'jp']),
    taxYear: z.number().int().min(2009).max(2100),
    methods: z
      .object({
        default: methodEnum.optional(),
        byAsset: z.record(z.string(), methodEnum).optional(),
      })
      .optional(),
    timeZone: z
      .string()
      .refine(isTimeZone, { message: 'Must be an IANA time zone, e.g. America/New_York' })
      .optional()
      .openapi({ example: 'America/New_York' }),
  })
  .openapi('CalculateRequest');

const json = z.record(z.string(), z.unknown());

/**
 * The engine's CalculationResult with decimals as strings. Nested records are left open
 * here; `packages/api-client` will tighten them when it is generated.
 */
export const CalculationSchema = z
  .object({
    engineVersion: z.string(),
    rulePack: z.object({ id: z.string(), version: z.string(), status: z.string() }),
    taxYear: z.number().int(),
    reportingCurrency: z.string(),
    timeZone: z.string(),
    methods: z.record(z.string(), z.string()),
    disposals: z.array(json),
    income: z.array(json),
    expenses: z.array(json),
    lots: z.array(json),
    holdings: z.array(json),
    issues: z.array(
      z.object({
        id: z.string(),
        kind: z.string(),
        eventIds: z.array(z.string()),
        asset: z.string().nullable(),
        taxYear: z.number().int(),
        impact: z.object({ min: z.string(), max: z.string() }),
        impactKnown: z.boolean(),
        message: z.string(),
        params: z.record(z.string(), z.string()),
        suggestedResolution: json.optional(),
      }),
    ),
    overrides: z.array(
      z.object({
        overrideId: z.string(),
        eventId: z.string(),
        status: z.string(),
        reason: z.string().optional(),
        appliedIncomeType: z.enum(incomeTypes).optional(),
        excludedAsSpam: z.literal(true).optional(),
        includedByException: z.literal(true).optional(),
      }),
    ),
    tokenExcludedEventIds: z.array(z.string()),
    transferMatches: z.array(
      z.object({ withdrawalId: z.string(), depositId: z.string(), transferId: z.string() }),
    ),
    summary: json,
  })
  .openapi('Calculation');
