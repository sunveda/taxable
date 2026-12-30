import type {
  ImportConflictLocation,
  BrokerStatementLine,
  OpeningPosition,
  PriceQuote,
} from '@svdt/domain';
import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Typed mirror of `migrations/*.sql`, which are the source of truth (RLS, roles and
 * functions live there). `test/schema.test.ts` exercises every table to catch drift.
 */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});
/** Our own schema, never `public` (see the migration header). */
const svdt = pgSchema('svdt');
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const tenants = svdt.table('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const users = svdt.table(
  'users',
  {
    tenantId: uuid('tenant_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    externalRef: text('external_ref'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const accounts = svdt.table(
  'accounts',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    name: text('name').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.name] })],
);

export const rawBlobs = svdt.table(
  'raw_blobs',
  {
    tenantId: uuid('tenant_id').notNull(),
    sha256: text('sha256').notNull(),
    content: bytea('content').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.sha256] })],
);

export const imports = svdt.table(
  'imports',
  {
    tenantId: uuid('tenant_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    userId: uuid('user_id').notNull(),
    accountName: text('account_name').notNull(),
    sha256: text('sha256').notNull(),
    filename: text('filename'),
    encoding: text('encoding').notNull(),
    importerId: text('importer_id').notNull(),
    stats: jsonb('stats').notNull(),
    warnings: jsonb('warnings').notNull(),
    warningCandidates: jsonb('warning_candidates').$type<Record<string, readonly string[]>>(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const importWriteCounts = svdt.table(
  'import_write_counts',
  {
    tenantId: uuid('tenant_id').notNull(),
    importId: uuid('import_id').notNull(),
    upserted: integer('upserted').notNull(),
    conflictCount: integer('conflict_count'),
    conflictLocations: jsonb('conflict_locations').$type<ImportConflictLocation[]>(),
    skippedWithdrawalPairs: integer('skipped_withdrawal_pairs'),
    supersededWithdrawalFees: integer('superseded_withdrawal_fees'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.importId] })],
);

export const events = svdt.table(
  'events',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: text('id').notNull(),
    accountName: text('account_name').notNull(),
    kind: text('kind').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    payload: jsonb('payload').notNull(),
    importId: uuid('import_id').notNull(),
    importerId: text('importer_id').notNull(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    supersededByImportId: uuid('superseded_by_import_id'),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.id] }),
    index('events_by_time').on(t.tenantId, t.userId, t.occurredAt, t.id),
  ],
);

export const overrides = svdt.table(
  'overrides',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    eventId: text('event_id').notNull(),
    author: text('author').notNull(),
    note: text('note'),
    action: jsonb('action').notNull(),
    createdAt: ts('created_at')
      .notNull()
      .default(sql`clock_timestamp()`),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.id] }),
    index('overrides_in_order').on(t.tenantId, t.userId, t.seq),
  ],
);

export const brokerStatements = svdt.table(
  'broker_statements',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: uuid('id').notNull().defaultRandom(),
    accountName: text('account_name').notNull(),
    taxYear: integer('tax_year').notNull(),
    sha256: text('sha256').notNull(),
    content: bytea('content').notNull(),
    lines: jsonb('lines').$type<BrokerStatementLine[]>().notNull(),
    lineCount: integer('line_count').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.id] })],
);

export const priceSnapshots = svdt.table(
  'price_snapshots',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: text('id').notNull(),
    quotes: jsonb('quotes').$type<PriceQuote[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.id] })],
);
export const openingBalances = svdt.table(
  'opening_balances',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: text('id').notNull(),
    currency: text('currency').$type<'USD' | 'JPY'>().notNull(),
    positions: jsonb('positions').$type<Omit<OpeningPosition, 'reason'>[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId, t.id] })],
);

export const savedCalculations = svdt.table(
  'saved_calculations',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    id: text('id').notNull(),
    jurisdiction: text('jurisdiction').$type<'us' | 'jp'>().notNull(),
    taxYear: integer('tax_year').notNull(),
    savedAt: ts('saved_at').notNull().defaultNow(),
    reportJson: text('report_json').notNull(),
    recordedZone: text('recorded_zone').generatedAlwaysAs(sql`svdt.saved_report_zone(report_json)`),
    sourceRefs:
      jsonb('source_refs').$type<Record<string, { importId: string; sourceRef: string }>>(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.id] }),
    index('saved_reports_by_time').on(t.tenantId, t.userId, t.savedAt, t.id),
  ],
);
