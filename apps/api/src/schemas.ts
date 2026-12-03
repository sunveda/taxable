import { isFiat, ledgerEventKinds, overrideNoteMaxLength } from '@svdt/domain';
import { z } from '@hono/zod-openapi';

/** Request/response schemas. The OpenAPI 3.1 document is generated from these (ADR-0011). */

export const decimal = z
  .string()
  .regex(/^\d+(\.\d+)?$/, 'a non-negative decimal string, e.g. "1234.56"')
  .openapi({ example: '1234.56' });
export const instant = z.iso
  .datetime({ offset: true })
  .openapi({ example: '2025-03-01T12:00:00Z' });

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
});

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
    conflicts: z
      .array(z.string())
      .openapi({ description: 'Event ids already used by another account; not written.' }),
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
        createdAt: z.string(),
      }),
    ),
  })
  .openapi('ImportList');

export const EventsQuery = z.object({
  account: z.string().min(1).optional().openapi({ description: 'Exact source account name.' }),
  kind: z
    .enum(ledgerEventKinds)
    .optional()
    .openapi({ description: 'Normalized ledger event type.' }),
  includeSourceRows: z
    .enum(['true', 'false'])
    .optional()
    .openapi({ description: 'Include original CSV fields for a single eventId.' }),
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

export const SourceRows = z.object({
  header: z.array(z.string()),
  rows: z.array(z.object({ line: z.number().int().positive(), fields: z.array(z.string()) })),
});
export const SavedSourceQuery = z.object({ eventId: z.string().min(1) });
export const SavedSourceRows = z
  .object({
    eventId: z.string(),
    importId: z.uuid(),
    filename: z.string().nullable(),
    sha256: z.string(),
    sourceRows: SourceRows,
  })
  .openapi('SavedSourceRows');

export const EventPageSchema = z
  .object({
    data: z.array(
      z.object({
        id: z.string(),
        accountName: z.string(),
        occurredAt: z.string(),
        importerId: z.string(),
        importId: z.string(),
        filename: z.string().nullable(),
        event: z.record(z.string(), z.unknown()).openapi({ description: 'A LedgerEvent.' }),
        sourceRows: SourceRows.nullable().optional(),
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .openapi('EventPage');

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
    z.object({ type: z.literal('revoke'), overrideId: z.uuid() }),
  ])
  .openapi('OverrideAction');

export const CreateOverrideBody = z
  .object({
    eventId: z.string().min(1),
    action: OverrideActionSchema,
    note: z.string().max(overrideNoteMaxLength).optional(),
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

const reviewKey = z.string().regex(/^[a-f0-9]{64}$/);

export const UnreportedRequest = z
  .object({
    accountName: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
    replacements: z
      .array(z.object({ previousId: z.uuid().toLowerCase(), currentId: z.uuid().toLowerCase() }))
      .optional()
      .describe('Explicit corrected-statement relationships within this account and year.'),
    confirmed: z
      .array(
        z.object({
          reviewKey,
          saleTransactionId: z
            .string()
            .trim()
            .min(1)
            .max(256)
            .regex(/^[^\p{Cc}]+$/u)
            .optional(),
        }),
      )
      .optional()
      .describe(
        'Confirm these disposals were absent from every Form 1099-DA, Form 1099-B and substitute statement received.',
      ),
  })
  .openapi('UnreportedSalesReviewRequest');

const worksheetColumns = z.object({
  description: z.string(),
  dateAcquired: z.string(),
  dateSold: z.string(),
  proceeds: z.string(),
  costBasis: z.string(),
  gain: z.string(),
});

export const UnreportedWorksheet = z
  .object({
    accountName: z.string(),
    statementIds: z.array(z.uuid()),
    entries: z.array(
      z.discriminatedUnion('status', [
        z.object({ disposalId: z.string(), status: z.literal('reported') }),
        z.object({
          disposalId: z.string(),
          status: z.literal('needs_review'),
          reason: z.enum(['statement_match', 'engine_issue', 'holding_period']),
        }),
        z.object({ disposalId: z.string(), status: z.literal('awaiting_confirmation'), reviewKey }),
        z.object({
          disposalId: z.string(),
          status: z.literal('draft'),
          columns: worksheetColumns.extend({
            box: z.enum(['I', 'L']),
            adjustmentCode: z.null(),
            adjustment: z.null(),
          }),
        }),
      ]),
    ),
  })
  .openapi('UnreportedSalesWorksheet');

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const inputLabel = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cs}]+$/u, 'Use printable text');
const preciseInstant = instant.refine(
  (value) =>
    Number.isFinite(Date.parse(value)) &&
    !/\.\d{3}0*[1-9]/.test(value) &&
    new Date(value).toISOString().length === 24,
  'Expected an ISO instant within four-digit UTC years at millisecond precision',
);
const quote = z
  .strictObject({
    asset: inputLabel,
    currency: z.string().regex(/^[A-Z]{3}$/, 'Expected a three-letter uppercase currency code'),
    timestamp: preciseInstant,
    unitPrice: decimal.max(128),
    source: inputLabel,
  })
  .openapi('PriceQuote');
export const PriceSnapshotBody = z
  .strictObject({
    quotes: z.array(quote).min(1).max(10_000),
  })
  .openapi('PriceSnapshotRequest');
export const SnapshotListQuery = z.object({ cursor: sha256.optional() });
export const PriceSnapshotParams = UserIdParams.extend({ snapshotId: sha256 });
export const PriceSnapshotMeta = z
  .object({ id: sha256, quoteCount: z.number().int() })
  .openapi('PriceSnapshotMetadata');
export const PriceSnapshotPage = z
  .object({ data: z.array(PriceSnapshotMeta), nextCursor: sha256.nullable() })
  .openapi('PriceSnapshotPage');
export const PriceSnapshot = PriceSnapshotMeta.extend({ quotes: z.array(quote) }).openapi(
  'PriceSnapshot',
);

const basisCurrency = z.enum(['USD', 'JPY']);
const openingPosition = z.strictObject({
  accountId: inputLabel,
  asset: inputLabel,
  asOf: preciseInstant,
  lots: z
    .array(
      z.strictObject({
        acquiredAt: preciseInstant,
        quantity: decimal.max(128).refine((s) => /[1-9]/.test(s), 'Lot quantity must be positive'),
        costBasis: decimal.max(128),
      }),
    )
    .min(1)
    .max(10000),
});
export const OpeningBalanceBody = z
  .strictObject({
    currency: basisCurrency,
    positions: z.array(openingPosition).min(1).max(1000),
  })
  .openapi('OpeningBalanceDeclaration');
export const OpeningBalanceMeta = z
  .object({
    id: sha256,
    currency: basisCurrency,
    positionCount: z.number().int(),
  })
  .openapi('OpeningBalanceMetadata');
export const OpeningBalance = OpeningBalanceMeta.extend({
  positions: z.array(openingPosition),
}).openapi('OpeningBalance');
export const OpeningBalancePage = z
  .object({ data: z.array(OpeningBalanceMeta), nextCursor: sha256.nullable() })
  .openapi('OpeningBalancePage');
export const OpeningBalanceParams = UserIdParams.extend({ balanceId: sha256 });

export const SavedCalculationQuery = z.object({ verify: z.literal('1').optional() });
export const SavedCalculationParams = UserIdParams.extend({ reportId: sha256 });
export const SavedCalculationPage = z
  .object({
    data: z.array(
      z.object({
        id: sha256,
        jurisdiction: z.enum(['us', 'jp']),
        taxYear: z.number().int(),
        savedAt: z.iso.datetime(),
      }),
    ),
    nextCursor: sha256.nullable(),
  })
  .openapi('SavedCalculationPage');

export const CalculateBody = z
  .object({
    jurisdiction: z.enum(['us', 'jp']),
    archiveReportId: sha256
      .optional()
      .describe('Save this calculation only if its report ID matches the supplied digest.'),
    openingBalanceId: sha256
      .optional()
      .describe('Use one saved opening-balance declaration in the reporting currency.'),
    priceSnapshotId: sha256
      .optional()
      .describe('Apply the saved quote snapshot belonging to this user.'),
    unreportedSales: UnreportedRequest.optional(),
    brokerStatementId: z
      .uuid()
      .toLowerCase()
      .optional()
      .describe('Compare one saved broker statement with the US calculation for its tax year.'),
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

export const DisposalPreviewBody = CalculateBody.pick({
  jurisdiction: true,
  methods: true,
  timeZone: true,
  openingBalanceId: true,
  priceSnapshotId: true,
})
  .extend({
    asOf: preciseInstant,
    accountId: inputLabel,
    asset: inputLabel.refine((asset) => !isFiat(asset), 'Choose a crypto asset'),
    quantity: decimal.max(128).refine((s) => /[1-9]/.test(s), 'Quantity must be positive'),
    proceeds: decimal.max(128).refine((s) => /[1-9]/.test(s), 'Proceeds must be positive'),
    currency: basisCurrency,
    sellingFee: decimal.max(128).optional(),
  })
  .strict()
  .openapi('DisposalPreviewRequest');

export const DisposalPreviewResult = z
  .object({
    hypothetical: z.literal(true),
    asOf: z.string(),
    jurisdiction: z.enum(['us', 'jp']),
    taxYear: z.number(),
    costBasisMethod: methodEnum
      .nullable()
      .describe(
        'Method used by the engine for the proposed asset, after rule-pack validation. Null if no method was resolved.',
      ),
    reportingCurrency: z.string(),
    timeZone: z.string(),
    accountId: z.string(),
    asset: z.string(),
    quantity: z.string(),
    proceeds: z.string(),
    sellingCosts: z.string(),
    costBasis: z.string(),
    gain: z.string(),
    holdingPeriodGains: z
      .object({
        short: z.string().nullable(),
        long: z.string().nullable(),
        unknown: z.string().nullable(),
      })
      .nullable()
      .describe(
        'US net gains by recorded holding period. A null bucket has no lines. Null for Japanese previews.',
      ),
    basisShortfall: z.boolean(),
    lines: z.array(
      z.object({
        quantity: z.string(),
        proceeds: z.string(),
        sellingCosts: z.string(),
        costBasis: z.string(),
        gain: z.string(),
        term: z.enum(['long', 'short']).nullable(),
        averageBasis: z
          .discriminatedUnion('method', [
            z.object({
              method: z.literal('MOVING_AVERAGE'),
              poolQuantity: z.string(),
              poolCost: z.string(),
            }),
            z.object({
              method: z.literal('TOTAL_AVERAGE'),
              openingQuantity: z.string(),
              openingCost: z.string(),
              acquiredQuantity: z.string(),
              acquiredCost: z.string(),
              unitCost: z.string(),
            }),
          ])
          .optional()
          .describe(
            'Pool inputs through the proposed instant, when the allocation consumes a Japanese average-cost pool.',
          ),
        lotId: z.string().nullable(),
        acquiredAt: z.string().nullable(),
        acquisitionEventId: z
          .string()
          .nullable()
          .describe(
            'Original ledger event for an identifiable US acquisition, including after transfers.',
          ),
        basisShortfall: z.boolean(),
      }),
    ),
    issues: z.array(
      z.object({
        sourceEventIds: z
          .array(z.string())
          .describe(
            'Recorded ledger entries for this issue. Matched transfers list withdrawal then deposit. An issue without a source entry returns an empty list.',
          ),
        kind: z.string(),
        asset: z.string().nullable(),
        message: z.string(),
        params: z.record(z.string(), z.string()),
      }),
    ),
  })
  .openapi('DisposalPreview');

const json = z.record(z.string(), z.unknown());

const reconciliation = z
  .object({
    statementId: z.uuid(),
    accountName: z.string(),
    toleranceUsd: z.string(),
    lines: z.array(
      z.object({
        sourceLine: z.number().int(),
        statuses: z.array(
          z.enum([
            'matched',
            'proceeds_mismatch',
            'basis_mismatch',
            'basis_missing_noncovered',
            'basis_not_provided',
            'not_in_engine',
            'needs_review',
            'aggregate_review',
            'engine_issue',
          ]),
        ),
        disposalIds: z.array(z.string()),
        engineProceeds: z.string().nullable(),
        engineBasis: z.string().nullable(),
        proceedsDifference: z.string().nullable(),
        basisDifference: z.string().nullable(),
      }),
    ),
    form8949Worksheet: z.object({
      status: z.enum(['available', 'unsupported_year']),
      entries: z.array(
        z.union([
          z.object({
            sourceLine: z.number().int(),
            status: z.literal('needs_review'),
            reason: z.enum([
              'unresolved_match',
              'engine_issue',
              'holding_period',
              'basis_reporting_unknown',
              'reported_basis_missing',
              'proceeds_difference',
            ]),
          }),
          z.object({
            sourceLine: z.number().int(),
            status: z.enum(['draft', 'verify_basis_correction']),
            columns: worksheetColumns.extend({
              box: z.enum(['G', 'H', 'J', 'K']),
              adjustmentCode: z.literal('B').nullable(),
              adjustment: z.string().nullable(),
            }),
          }),
        ]),
      ),
    }),
    unpairedDisposals: z.array(
      z.object({ disposalId: z.string(), status: z.enum(['not_on_form', 'needs_review']) }),
    ),
  })
  .openapi('BrokerReconciliation');

export const ReportProvenance = z
  .strictObject({
    format: z.literal('svdt-calculation-v1'),
    inputs: z.strictObject({
      ledger: sha256,
      overrides: sha256,
      prices: sha256,
      openingPositions: sha256,
      settings: sha256,
      brokerEvidence: sha256,
    }),
    outputHash: sha256,
    reportId: sha256,
  })
  .openapi('CalculationProvenance');

const reportPairQuery = z.object({
  after: sha256,
  offset: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,9})$/)
    .optional(),
});
export const CompareReportsQuery = reportPairQuery
  .extend({ download: z.literal('1').optional() })
  .refine(({ download, offset }) => !download || offset === undefined, {
    message: 'A complete comparison download cannot specify an offset',
  });
export const PreviewQuery = reportPairQuery
  .partial()
  .extend({ download: z.literal('1').optional() })
  .refine(({ download, after, offset }) => !download || (!!after && offset === undefined), {
    message: 'A preview download requires the reviewed after ID and cannot specify an offset',
  })
  .refine(({ offset, after }) => !offset || offset === '0' || !!after, {
    message: 'Paging a preview requires the reviewed after ID',
  });
export const PreviewBody = CalculateBody.omit({ archiveReportId: true })
  .strict()
  .openapi('PreviewCalculationRequest');
export const ReportComparison = z
  .object({
    before: sha256,
    after: sha256,
    changedInputs: z.array(ReportProvenance.shape.inputs.keyof()),
    changes: z.array(
      z.discriminatedUnion('change', [
        z.object({
          path: z.string(),
          change: z.literal('added'),
          after: z.unknown().nonoptional(),
        }),
        z.object({
          path: z.string(),
          change: z.literal('removed'),
          before: z.unknown().nonoptional(),
        }),
        z.object({
          path: z.string(),
          change: z.literal('modified'),
          before: z.unknown().nonoptional(),
          after: z.unknown().nonoptional(),
        }),
      ]),
    ),
    totalChanges: z.number().int().nonnegative(),
    nextOffset: z.number().int().nonnegative().nullable(),
  })
  .openapi('SavedCalculationComparison');

const directValuationSource = z
  .union([
    z.object({ kind: z.enum(['report_currency', 'event_value']), asset: z.string() }),
    z.object({ kind: z.enum(['price_quote', 'converted_event_value']), asset: z.string(), quote }),
    z.object({
      kind: z.literal('unit_price_override'),
      asset: z.string(),
      unitPrice: decimal,
      overrideId: z.string(),
    }),
  ])
  .openapi('DirectValuationSource');
const valuationSource = z
  .union([
    directValuationSource,
    z.object({ kind: z.literal('trade_implied'), from: directValuationSource }),
    z.object({ kind: z.literal('stated_proceeds'), overrideId: z.string() }),
    z.object({ kind: z.enum(['missing_price', 'non_taxable']) }),
  ])
  .openapi('ValuationSource');

/**
 * The engine's CalculationResult with decimals as strings. Nested records are left open
 * here; `packages/api-client` will tighten them when it is generated.
 */
export const CalculationSchema = z
  .object({
    provenance: ReportProvenance,
    engineVersion: z.string(),
    rulePack: z.object({ id: z.string(), version: z.string(), status: z.string() }),
    taxYear: z.number().int(),
    reportingCurrency: z.string(),
    reconciliation: reconciliation.optional(),
    unreportedSalesWorksheet: UnreportedWorksheet.optional(),
    timeZone: z.string(),
    methods: z.record(z.string(), z.string()),
    disposals: z.array(
      z.looseObject({
        proceedsSource: valuationSource,
        sellingCostsSource: valuationSource.optional(),
      }),
    ),
    income: z.array(z.looseObject({ valueSource: valuationSource })),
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
      }),
    ),
    correctionHistory: z
      .array(
        z
          .object({ ...OverrideSchema.shape, note: z.string().optional() })
          .openapi('ReportCorrection'),
      )
      .optional(),
    transferMatches: z.array(
      z.object({
        withdrawalId: z.string(),
        depositId: z.string(),
        transferId: z.string(),
        evidence: z
          .object({
            asset: z.string(),
            fromAccountId: z.string(),
            toAccountId: z.string(),
            withdrawnAt: z.string(),
            depositedAt: z.string(),
            sentQuantity: z.string(),
            receivedQuantity: z.string(),
            feeQuantity: z.string(),
          })
          .nullish(),
      }),
    ),
    summary: json,
  })
  .openapi('Calculation');

export const BrokerStatementQuery = ImportQuery.pick({ account: true }).extend({
  taxYear: z.coerce.number().int().min(2025).max(9999).openapi({ example: 2025 }),
});
export const BrokerStatementParams = UserIdParams.extend({ statementId: z.uuid() });
export const BrokerStatementMeta = z
  .object({
    id: z.uuid(),
    accountName: z.string(),
    taxYear: z.number().int(),
    sha256: z.string(),
    lineCount: z.number().int(),
    createdAt: z.string(),
  })
  .openapi('BrokerStatementMetadata');
export const BrokerStatementSchema = BrokerStatementMeta.extend({
  lines: z.array(
    z.object({
      sourceLine: z.number().int(),
      kind: z.enum(['sale', 'aggregate']),
      asset: z.string(),
      quantity: decimal,
      dateAcquired: z.iso.date().nullable(),
      saleTransactionId: z.string().optional(),
      basisReported: z.boolean().nullable(),
      dateSold: z.iso.date().nullable(),
      proceeds: z.string().regex(/^-?\d+(?:\.\d+)?$/),
      costBasis: decimal.nullable(),
      coverage: z.enum(['covered', 'noncovered', 'unknown']),
    }),
  ),
}).openapi('BrokerStatement');
export const BrokerStatementPage = z
  .object({
    data: z.array(BrokerStatementMeta),
    nextCursor: z.uuid().nullable(),
  })
  .openapi('BrokerStatementPage');
export const BrokerStatementListQuery = BrokerStatementQuery.extend({
  cursor: z.uuid().optional(),
});
