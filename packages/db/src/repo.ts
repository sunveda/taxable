import { createHash, randomBytes } from 'node:crypto';
import {
  importConflict,
  partitionImportEvents,
  type ImportConflict,
  type LedgerEvent,
  type ReceiptTokenRules,
} from '@svdt/domain';
import { and, asc, desc, eq, gt, or, sql } from 'drizzle-orm';
import type { Database, Tx } from './client';
import {
  accounts,
  events,
  imports,
  importOutcomes,
  overrides,
  rawBlobs,
  receiptTokenDecisions as tokenDecisions,
  tenants,
  users,
} from './schema';

/**
 * Data access. Every function takes a transaction from `withTenant` and still filters by
 * tenant explicitly: RLS is the second line of defence, not the only one (ADR-0011).
 */

export interface Caller {
  tenantId: string;
  keyName: string;
}

export const API_KEY_PREFIX = 'svdt_';

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Owner operation (CLI): creates a key and returns it. Only its hash is stored. */
export async function createApiKey(
  database: Database,
  tenantSlug: string,
  name: string,
): Promise<{ key: string; tenantId: string }> {
  const [tenant] = await database.db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.slug, tenantSlug));
  if (!tenant) throw new Error(`No tenant "${tenantSlug}"`);
  const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
  await database.db.execute(
    sql`insert into svdt.api_keys (tenant_id, name, key_hash) values (${tenant.id}, ${name}, ${hashApiKey(key)})`,
  );
  return { key, tenantId: tenant.id };
}

/** Owner operation (CLI, tests): creates a tenant. */
export async function createTenant(
  database: Database,
  slug: string,
  name: string,
): Promise<string> {
  const [row] = await database.db
    .insert(tenants)
    .values({ slug, name })
    .returning({ id: tenants.id });
  return row!.id;
}

export async function authenticate(tx: Tx, key: string): Promise<Caller | null> {
  if (!key.startsWith(API_KEY_PREFIX)) return null;
  const result = (await tx.execute(
    sql`select tenant_id, key_name from svdt.authenticate(${hashApiKey(key)})`,
  )) as unknown as { rows: { tenant_id: string; key_name: string }[] };
  const row = result.rows[0];
  return row ? { tenantId: row.tenant_id, keyName: row.key_name } : null;
}

// --- Users ------------------------------------------------------------------------------

export interface UserRow {
  id: string;
  externalRef: string | null;
  createdAt: string;
}

export async function createUser(
  tx: Tx,
  tenantId: string,
  externalRef: string | null,
): Promise<UserRow | null> {
  const [row] = await tx
    .insert(users)
    .values({ tenantId, externalRef })
    .onConflictDoNothing()
    .returning({ id: users.id, externalRef: users.externalRef, createdAt: users.createdAt });
  return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
}

export async function getUser(tx: Tx, tenantId: string, userId: string): Promise<UserRow | null> {
  const [row] = await tx
    .select({ id: users.id, externalRef: users.externalRef, createdAt: users.createdAt })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
  return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
}

const userDecisions = (tenantId: string, userId: string) =>
  and(eq(tokenDecisions.tenantId, tenantId), eq(tokenDecisions.userId, userId));

export async function getReceiptTokenRules(
  tx: Tx,
  tenantId: string,
  userId: string,
): Promise<ReceiptTokenRules> {
  const rows = await tx
    .selectDistinctOn([tokenDecisions.asset], {
      asset: tokenDecisions.asset,
      rule: tokenDecisions.rule,
    })
    .from(tokenDecisions)
    .where(userDecisions(tenantId, userId))
    .orderBy(tokenDecisions.asset, desc(tokenDecisions.seq));
  const rules: ReceiptTokenRules = {};
  for (const { asset, rule } of rows) if (rule) rules[asset] = rule;
  return rules;
}

export async function listReceiptTokenDecisions(tx: Tx, tenantId: string, userId: string) {
  const rows = await tx
    .select({
      asset: tokenDecisions.asset,
      rule: tokenDecisions.rule,
      author: tokenDecisions.author,
      createdAt: tokenDecisions.createdAt,
    })
    .from(tokenDecisions)
    .where(userDecisions(tenantId, userId))
    .orderBy(desc(tokenDecisions.seq));
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export async function setReceiptTokenRule(
  tx: Tx,
  tenantId: string,
  userId: string,
  asset: string,
  rule: ReceiptTokenRules[string] | null,
  author: string,
) {
  // Serialize decisions per user. A repeated request leaves the effective state and audit trail intact.
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .for('no key update');
  if (!user) return null;
  const rules = await getReceiptTokenRules(tx, tenantId, userId);
  if ((rules[asset] ?? null) === rule) return rules;
  await tx.insert(tokenDecisions).values({ tenantId, userId, asset, rule, author });
  if (rule === null) delete rules[asset];
  else rules[asset] = rule;
  return rules;
}

/** Deletes the user and every layer of their data. Returns false if there was no such user. */
export async function purgeUser(tx: Tx, userId: string): Promise<boolean> {
  const result = (await tx.execute(
    sql`select svdt.purge_user(${userId}) as purged`,
  )) as unknown as {
    rows: { purged: boolean }[];
  };
  return result.rows[0]?.purged === true;
}

// --- Imports ----------------------------------------------------------------------------

export interface SaveImportInput {
  tenantId: string;
  userId: string;
  accountName: string;
  content: Uint8Array;
  filename: string | null;
  encoding: string;
  importerId: string;
  stats: unknown;
  warnings: unknown;
  events: readonly LedgerEvent[];
}

export interface SaveImportResult {
  importId: string;
  sha256: string;
  /** Events written (new or re-normalized). */
  upserted: number;
  /** Ids already used by another account of this user, or repeated in the file; not written. */
  conflicts: string[];
  conflictDetails: ImportConflict[];
}

/** Serialize full address imports, including the first two concurrent uploads. */
export async function checkBitcoinSnapshot(
  tx: Tx,
  tenantId: string,
  userId: string,
  account: string,
  address: string,
  next: readonly LedgerEvent[],
) {
  await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .for('update');
  const prior = await tx
    .select({ id: events.id, account: events.accountName })
    .from(events)
    .where(
      and(
        eq(events.tenantId, tenantId),
        eq(events.userId, userId),
        sql`starts_with(${events.id}, ${'bitcoin:' + address + ':'})`,
      ),
    );
  const ids = new Set(next.map((e) => e.id));
  return prior.every((row) => row.account === account && ids.has(row.id));
}

const CHUNK = 500;

/**
 * Stores the raw file (once per content hash), records the import, and upserts its events.
 * Re-importing the same or an updated export rewrites events by id (re-normalization,
 * ADR-0009), but never takes over an id that belongs to a different account.
 */
export async function saveImport(tx: Tx, input: SaveImportInput): Promise<SaveImportResult> {
  const { tenantId, userId, accountName } = input;
  const sha256 = createHash('sha256').update(input.content).digest('hex');
  await tx.insert(accounts).values({ tenantId, userId, name: accountName }).onConflictDoNothing();
  await tx
    .insert(rawBlobs)
    .values({ tenantId, sha256, content: input.content, sizeBytes: input.content.byteLength })
    .onConflictDoNothing();
  const [imp] = await tx
    .insert(imports)
    .values({
      tenantId,
      userId,
      accountName,
      sha256,
      filename: input.filename,
      encoding: input.encoding,
      importerId: input.importerId,
      stats: input.stats,
      warnings: input.warnings,
    })
    .returning({ id: imports.id });
  const importId = imp!.id;

  let upserted = 0;
  const { unique, conflictDetails } = partitionImportEvents(input.events);
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const written = await tx
      .insert(events)
      .values(
        chunk.map((e) => ({
          tenantId,
          userId,
          id: e.id,
          accountName,
          kind: e.kind,
          occurredAt: new Date(e.timestamp),
          payload: e,
          importId,
          importerId: input.importerId,
        })),
      )
      .onConflictDoUpdate({
        target: [events.tenantId, events.userId, events.id],
        set: {
          kind: sql`excluded.kind`,
          occurredAt: sql`excluded.occurred_at`,
          payload: sql`excluded.payload`,
          importId: sql`excluded.import_id`,
          importerId: sql`excluded.importer_id`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`${events.accountName} = excluded.account_name`,
      })
      .returning({ id: events.id });
    upserted += written.length;
    const ok = new Set(written.map((w) => w.id));
    for (const e of chunk)
      if (!ok.has(e.id)) conflictDetails.push(importConflict(e, 'other_account'));
  }
  await tx
    .insert(importOutcomes)
    .values({ tenantId, importId, upserted, conflicts: conflictDetails });
  return {
    importId,
    sha256,
    upserted,
    conflicts: conflictDetails.map((item) => item.eventId),
    conflictDetails,
  };
}

// --- Events -----------------------------------------------------------------------------

export interface EventRow {
  id: string;
  accountName: string;
  occurredAt: string;
  importerId: string;
  filename: string | null;
  event: LedgerEvent;
}

/** Keyset pagination by (occurred_at, id). */
export async function listEvents(
  tx: Tx,
  tenantId: string,
  userId: string,
  opts: { limit: number; eventId?: string; after?: { occurredAt: string; id: string } },
): Promise<EventRow[]> {
  const scope = and(
    eq(events.tenantId, tenantId),
    eq(events.userId, userId),
    opts.eventId === undefined ? undefined : eq(events.id, opts.eventId),
  );
  const rows = await tx
    .select({
      id: events.id,
      accountName: events.accountName,
      occurredAt: events.occurredAt,
      importerId: events.importerId,
      filename: imports.filename,
      payload: events.payload,
    })
    .from(events)
    .leftJoin(
      imports,
      and(
        eq(imports.tenantId, events.tenantId),
        eq(imports.userId, events.userId),
        eq(imports.id, events.importId),
      ),
    )
    .where(
      opts.after
        ? and(
            scope,
            or(
              gt(events.occurredAt, new Date(opts.after.occurredAt)),
              and(
                eq(events.occurredAt, new Date(opts.after.occurredAt)),
                gt(events.id, opts.after.id),
              ),
            ),
          )
        : scope,
    )
    .orderBy(asc(events.occurredAt), asc(events.id))
    .limit(opts.limit);
  return rows.map(({ payload, occurredAt, ...r }) => ({
    ...r,
    occurredAt: occurredAt.toISOString(),
    event: payload as LedgerEvent,
  }));
}

export async function eventExists(
  tx: Tx,
  tenantId: string,
  userId: string,
  eventId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.tenantId, tenantId), eq(events.userId, userId), eq(events.id, eventId)));
  return row !== undefined;
}

/**
 * Whether `eventId` names something an override can target: a stored event, or a transfer
 * the matcher builds from two stored events (`transfer:<withdrawal>><deposit>`). If a later
 * import breaks that match, the override is reported as orphaned, never dropped.
 */
export async function overrideTargetExists(
  tx: Tx,
  tenantId: string,
  userId: string,
  eventId: string,
): Promise<boolean> {
  if (!eventId.startsWith(TRANSFER_PREFIX)) return eventExists(tx, tenantId, userId, eventId);
  const rest = eventId.slice(TRANSFER_PREFIX.length);
  for (let i = rest.indexOf('>'); i > 0; i = rest.indexOf('>', i + 1)) {
    const [w, d] = [rest.slice(0, i), rest.slice(i + 1)];
    if (
      (await eventExists(tx, tenantId, userId, w)) &&
      (await eventExists(tx, tenantId, userId, d))
    ) {
      return true;
    }
  }
  return false;
}

const TRANSFER_PREFIX = 'transfer:';

export interface ImportRow {
  id: string;
  accountName: string;
  filename: string | null;
  importerId: string;
  stats: { rows: number; imported: number; skipped: number };
  warningCount: number;
  upserted: number | null;
  conflictCount: number | null;
  createdAt: string;
}

// Older or incomplete imports can have a JSON null in the warnings column.
const warningArray = sql`case when jsonb_typeof(${imports.warnings}) = 'array' then ${imports.warnings} else '[]'::jsonb end`;
const warningCount = sql<number>`jsonb_array_length(${warningArray})`;

export async function getImportWarnings(
  tx: Tx,
  tenantId: string,
  userId: string,
  importId: string,
  offset: number,
  limit: number,
) {
  const range = `$[${offset} to ${offset + limit - 1}]`;
  const [row] = await tx
    .select({
      accountName: imports.accountName,
      filename: imports.filename,
      total: warningCount,
      data: sql<
        {
          line: number | null;
          code: string;
          message: string;
          messageJa?: string;
          eventId?: string;
        }[]
      >`jsonb_path_query_array(${warningArray}, ${range}::jsonpath)`,
    })
    .from(imports)
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  return row;
}

const outcomeJoin = and(
  eq(importOutcomes.tenantId, imports.tenantId),
  eq(importOutcomes.importId, imports.id),
);

export async function getImportConflicts(
  tx: Tx,
  tenantId: string,
  userId: string,
  importId: string,
  offset: number,
  limit: number,
) {
  const range = `$[${offset} to ${offset + limit - 1}]`;
  const [row] = await tx
    .select({
      accountName: imports.accountName,
      filename: imports.filename,
      total: importOutcomes.conflictCount,
      data: sql<
        ImportConflict[]
      >`jsonb_path_query_array(${importOutcomes.conflicts}, ${range}::jsonpath)`,
    })
    .from(imports)
    .innerJoin(importOutcomes, outcomeJoin)
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  return row;
}

/** Newest first. */
export async function listImports(tx: Tx, tenantId: string, userId: string): Promise<ImportRow[]> {
  const rows = await tx
    .select({
      id: imports.id,
      accountName: imports.accountName,
      filename: imports.filename,
      importerId: imports.importerId,
      stats: imports.stats,
      warningCount,
      upserted: importOutcomes.upserted,
      conflictCount: importOutcomes.conflictCount,
      createdAt: imports.createdAt,
    })
    .from(imports)
    .leftJoin(importOutcomes, outcomeJoin)
    .where(and(eq(imports.tenantId, tenantId), eq(imports.userId, userId)))
    .orderBy(desc(imports.createdAt), desc(imports.id));
  return rows.map(({ stats, createdAt, ...r }) => ({
    ...r,
    stats: stats as ImportRow['stats'],
    createdAt: createdAt.toISOString(),
  }));
}

/** The user's whole normalized ledger, for a calculation. */
export async function loadLedger(tx: Tx, tenantId: string, userId: string): Promise<LedgerEvent[]> {
  const rows = await tx
    .select({ payload: events.payload })
    .from(events)
    .where(and(eq(events.tenantId, tenantId), eq(events.userId, userId)))
    .orderBy(asc(events.occurredAt), asc(events.id));
  return rows.map((r) => r.payload as LedgerEvent);
}

// --- Overrides --------------------------------------------------------------------------

export interface OverrideRow {
  id: string;
  eventId: string;
  author: string;
  note: string | null;
  action: unknown;
  createdAt: string;
}

const overrideColumns = {
  id: overrides.id,
  eventId: overrides.eventId,
  author: overrides.author,
  note: overrides.note,
  action: overrides.action,
  createdAt: overrides.createdAt,
};

export async function addOverride(
  tx: Tx,
  input: {
    tenantId: string;
    userId: string;
    eventId: string;
    author: string;
    note: string | null;
    action: unknown;
  },
): Promise<OverrideRow> {
  const [row] = await tx.insert(overrides).values(input).returning(overrideColumns);
  return { ...row!, createdAt: row!.createdAt.toISOString() };
}

/** In insertion order: the order the override layer is applied in. */
export async function listOverrides(
  tx: Tx,
  tenantId: string,
  userId: string,
): Promise<OverrideRow[]> {
  const rows = await tx
    .select(overrideColumns)
    .from(overrides)
    .where(and(eq(overrides.tenantId, tenantId), eq(overrides.userId, userId)))
    .orderBy(asc(overrides.seq));
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}
