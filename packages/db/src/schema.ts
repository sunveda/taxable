import type { ImportConflict } from '@svdt/domain';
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
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
);

export const importOutcomes = svdt.table(
  'import_outcomes',
  {
    tenantId: uuid('tenant_id').notNull(),
    importId: uuid('import_id').notNull(),
    upserted: integer('upserted').notNull(),
    conflicts: jsonb('conflicts').$type<ImportConflict[]>().notNull(),
    conflictCount: integer('conflict_count')
      .notNull()
      .generatedAlwaysAs(sql`jsonb_array_length(conflicts)`),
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
    createdAt: ts('created_at').notNull().defaultNow(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.userId, t.id] }),
    index('overrides_in_order').on(t.tenantId, t.userId, t.seq),
  ],
);

export const receiptTokenDecisions = svdt.table(
  'receipt_token_decisions',
  {
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    asset: text('asset').notNull(),
    rule: text('rule', { enum: ['allow', 'deny'] }),
    author: text('author').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('receipt_token_decisions_by_asset').on(t.tenantId, t.userId, t.asset, t.seq.desc()),
  ],
);
