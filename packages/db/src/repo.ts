import { createHash, randomBytes } from 'node:crypto';
import {
  afterLedgerYear,
  startOfLedgerYear,
  planImportWrites,
  type LedgerEvent,
  type LedgerEventFilters,
} from '@svdt/domain';
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  inArray,
  ne,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import type { Database, Tx } from './client';
import {
  accounts,
  events,
  imports,
  importWriteCounts,
  overrides,
  rawBlobs,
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

/** Keep the owner present until a user-scoped immutable record has been written. */
export function lockSnapshotOwner(tx: Tx, tenantId: string, userId: string) {
  return lockOwner(tx, tenantId, userId, 'key share');
}

/** Serialize imports and corrections for one ledger while allowing snapshot writes. */
export function lockLedgerOwner(tx: Tx, tenantId: string, userId: string) {
  return lockOwner(tx, tenantId, userId, 'no key update');
}

async function lockOwner(
  tx: Tx,
  tenantId: string,
  userId: string,
  mode: 'key share' | 'no key update',
) {
  const [owner] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)))
    .for(mode);
  return Boolean(owner);
}

export async function getUser(tx: Tx, tenantId: string, userId: string): Promise<UserRow | null> {
  const [row] = await tx
    .select({ id: users.id, externalRef: users.externalRef, createdAt: users.createdAt })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, userId)));
  return row ? { ...row, createdAt: row.createdAt.toISOString() } : null;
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
  warningCandidates?: ReadonlyMap<number, readonly string[]>;
  pairedWithdrawals?: ReadonlySet<number>;
  /** Replacement source events and how to identify a previous withdrawal’s generated fee. */
  withdrawalFeeCorrection?: {
    sourceEventIds: readonly string[];
    generatedFees: (content: Uint8Array) => Map<string, string>;
  };
  events: readonly LedgerEvent[];
}

export interface SaveImportResult {
  importId: string;
  sha256: string;
  /** Events written (new or re-normalized). */
  upserted: number;
  skippedWithdrawalPairs: number;
  supersededWithdrawalFees: number;
  /** Ids already used by another account of this user, or repeated in the file; not written. */
  conflicts: string[];
  hasConflictReport?: true;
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
      warningCandidates: input.warningCandidates
        ? Object.fromEntries(input.warningCandidates)
        : null,
    })
    .returning({ id: imports.id });
  const importId = imp!.id;

  let upserted = 0;
  // The ledger owner lock covers this lookup and all batches. Retired fees
  // still belong to the original upload account, just like active events.
  const pairIds = new Set<string>();
  for (const index of input.pairedWithdrawals ?? []) {
    pairIds.add(input.events[index]!.id);
    pairIds.add(input.events[index + 1]!.id);
  }
  const ids = [...pairIds];
  const foreign = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await tx
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.tenantId, tenantId),
          eq(events.userId, userId),
          ne(events.accountName, accountName),
          inArray(events.id, ids.slice(i, i + CHUNK)),
        ),
      );
    for (const row of rows) foreign.add(row.id);
  }
  const {
    accepted: unique,
    seen,
    conflicts,
    conflictLocations,
    recordConflict,
    pairedIds,
    skippedWithdrawalPairs,
  } = planImportWrites(input.events, input.pairedWithdrawals, (id) => foreign.has(id));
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
          supersededByImportId: null,
        },
        setWhere: sql`${events.accountName} = excluded.account_name`,
      })
      .returning({ id: events.id });
    upserted += written.length;
    const ok = new Set(written.map((w) => w.id));
    for (const e of chunk) {
      if (ok.has(e.id)) continue;
      // Even a caller that omitted the owner lock must not commit half a pair.
      if (pairedIds.has(e.id)) throw new Error('Withdrawal fee ownership changed during import');
      recordConflict(e);
    }
  }
  let supersededWithdrawalFees = 0;
  if (input.withdrawalFeeCorrection) {
    const conflicted = new Set(conflicts);
    const feeIds = input.withdrawalFeeCorrection.sourceEventIds
      .filter((id) => seen.has(id) && !conflicted.has(id) && !seen.has(id + ':fee'))
      .map((id) => id + ':fee');
    supersededWithdrawalFees = await retireWithdrawalFees(
      tx,
      input,
      importId,
      feeIds,
      input.withdrawalFeeCorrection.generatedFees,
    );
  }
  await tx.insert(importWriteCounts).values({
    tenantId,
    importId,
    upserted,
    conflictCount: conflicts.length,
    ...(conflictLocations.length && { conflictLocations }),
    skippedWithdrawalPairs,
    supersededWithdrawalFees,
  });
  return {
    importId,
    sha256,
    upserted,
    skippedWithdrawalPairs,
    supersededWithdrawalFees,
    ...(conflictLocations.length && { hasConflictReport: true as const }),
    conflicts,
  };
}

/** The parent upsert serializes competing corrections. Compare the fee's import ID again
 * on retirement so a concurrent independent fee with the same ID survives. */
async function retireWithdrawalFees(
  tx: Tx,
  { tenantId, userId, accountName, importerId }: SaveImportInput,
  correctingImportId: string,
  feeIds: readonly string[],
  generatedFees: (content: Uint8Array) => Map<string, string>,
): Promise<number> {
  let retired = 0;
  const scope = and(
    eq(events.tenantId, tenantId),
    eq(events.userId, userId),
    isNull(events.supersededByImportId),
    eq(events.accountName, accountName),
    eq(events.importerId, importerId),
    eq(events.kind, 'fee'),
  );
  const byImport = new Map<string, { id: string; sourceRef: string }[]>();
  for (let i = 0; i < feeIds.length; i += CHUNK) {
    const rows = await tx
      .select({
        id: events.id,
        importId: events.importId,
        sourceRef: sql<string>`${events.payload}->>'sourceRef'`,
      })
      .from(events)
      .where(and(scope, inArray(events.id, feeIds.slice(i, i + CHUNK))));
    for (const row of rows) {
      const group = byImport.get(row.importId) ?? [];
      group.push(row);
      byImport.set(row.importId, group);
    }
  }
  for (const [importId, rows] of byImport) {
    const source = await getImportSource(tx, tenantId, userId, importId);
    if (!source) continue;
    const verified = generatedFees(source.content);
    const ids = rows.filter((row) => verified.get(row.sourceRef) === row.id).map((row) => row.id);
    for (let i = 0; i < ids.length; i += CHUNK) {
      const updated = await tx
        .update(events)
        .set({ supersededByImportId: correctingImportId, updatedAt: sql`now()` })
        .where(
          and(scope, eq(events.importId, importId), inArray(events.id, ids.slice(i, i + CHUNK))),
        )
        .returning({ id: events.id });
      retired += updated.length;
    }
  }
  return retired;
}

export async function getImportSource(tx: Tx, tenantId: string, userId: string, importId: string) {
  const [source] = await tx
    .select({
      filename: imports.filename,
      importerId: imports.importerId,
      sha256: imports.sha256,
      content: rawBlobs.content,
    })
    .from(imports)
    .innerJoin(
      rawBlobs,
      and(eq(rawBlobs.tenantId, imports.tenantId), eq(rawBlobs.sha256, imports.sha256)),
    )
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  return source;
}

// --- Events -----------------------------------------------------------------------------

export interface EventRow {
  importId: string;
  id: string;
  accountName: string;
  occurredAt: string;
  importerId: string;
  filename: string | null;
  event: LedgerEvent;
}

function activeEventScope(tenantId: string, userId: string, filters: LedgerEventFilters = {}) {
  return and(
    eq(events.tenantId, tenantId),
    eq(events.userId, userId),
    isNull(events.supersededByImportId),
    filters.fromYear === undefined
      ? undefined
      : gte(events.occurredAt, startOfLedgerYear(filters.fromYear, filters.timeZone)),
    filters.throughYear === undefined
      ? undefined
      : lt(events.occurredAt, afterLedgerYear(filters.throughYear, filters.timeZone)),
    filters.importId === undefined ? undefined : eq(events.importId, filters.importId),
    filters.account === undefined ? undefined : eq(events.accountName, filters.account),
    filters.wallet === undefined
      ? undefined
      : sql`case when ${events.kind} = 'transfer' then ${filters.wallet} in (${events.payload}->>'fromAccountId', ${events.payload}->>'toAccountId') else ${events.payload}->>'accountId' = ${filters.wallet} end`,
    filters.asset === undefined
      ? undefined
      : sql`${filters.asset} in (
          ${events.payload}->>'asset',
          ${events.payload}->'sent'->>'asset',
          ${events.payload}->'received'->>'asset',
          ${events.payload}->'fee'->>'asset'
        )`,
    filters.kind === undefined ? undefined : eq(events.kind, filters.kind),
    filters.eventId === undefined ? undefined : eq(events.id, filters.eventId),
  );
}

export async function countLedgerEvents(
  tx: Tx,
  tenantId: string,
  userId: string,
  filters: LedgerEventFilters,
) {
  const [row] = await tx
    .select({ total: count() })
    .from(events)
    .where(activeEventScope(tenantId, userId, filters));
  return row!.total;
}

export async function getLedgerSummary(tx: Tx, tenantId: string, userId: string) {
  const [summary] = await tx
    .select({
      eventCount: count(),
      sourceAccountCount: countDistinct(events.accountName),
    })
    .from(events)
    .where(activeEventScope(tenantId, userId));
  return summary!;
}

/** Keyset pagination by (occurred_at, id). */
export async function listEvents(
  tx: Tx,
  tenantId: string,
  userId: string,
  opts: LedgerEventFilters & {
    limit?: number;
    after?: { occurredAt: string; id: string };
  },
): Promise<EventRow[]> {
  const scope = activeEventScope(tenantId, userId, opts);
  const query = tx
    .select({
      id: events.id,
      importId: events.importId,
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
    .orderBy(asc(events.occurredAt), asc(events.id));
  const rows = await (opts.limit === undefined ? query : query.limit(opts.limit));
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
    .where(
      and(
        eq(events.tenantId, tenantId),
        eq(events.userId, userId),
        isNull(events.supersededByImportId),
        eq(events.id, eventId),
      ),
    );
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
  sha256?: string;
  id: string;
  accountName: string;
  filename: string | null;
  importerId: string;
  stats: { rows: number; imported: number; skipped: number };
  upserted?: number;
  hasConflictReport?: true;
  writeDetails?: {
    conflictCount: number;
    skippedWithdrawalPairs: number;
    supersededWithdrawalFees: number;
  };
  warningCount: number;
  createdAt: string;
}

// Older or incomplete imports can have a JSON null in the warnings column.
const warningArray = sql`case when jsonb_typeof(${imports.warnings}) = 'array' then ${imports.warnings} else '[]'::jsonb end`;
const warningCount = sql<number>`jsonb_array_length(${warningArray})`;

export async function getImportConflictLocations(
  tx: Tx,
  tenantId: string,
  userId: string,
  importId: string,
) {
  const [row] = await tx
    .select({
      locations: importWriteCounts.conflictLocations,
      count: importWriteCounts.conflictCount,
    })
    .from(imports)
    .innerJoin(
      importWriteCounts,
      and(
        eq(importWriteCounts.tenantId, imports.tenantId),
        eq(importWriteCounts.importId, imports.id),
      ),
    )
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  if (
    !row?.locations ||
    !Array.isArray(row.locations) ||
    !row.locations.length ||
    row.locations.length !== row.count
  )
    return undefined;
  return row.locations;
}

/** Project only the two export columns in one read. No source file or event lookup. */
export async function getImportWarningLines(
  tx: Tx,
  tenantId: string,
  userId: string,
  importId: string,
) {
  const [row] = await tx
    .select({
      lines: sql<{ code: string; line: number | null }[]>`to_jsonb(array(
     select jsonb_build_object('code', item->'code', 'line', item->'line')
     from jsonb_array_elements(${warningArray}) with ordinality as w(item, position)
     order by position
   ))`,
    })
    .from(imports)
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  return row?.lines;
}

export async function getImportWarnings(
  tx: Tx,
  tenantId: string,
  userId: string,
  importId: string,
  offset: number,
  limit: number,
  code?: string,
  sourceLine?: number,
) {
  const byCode = code
    ? sql`jsonb_path_query_array(${warningArray}, '$[*] ? (@.code == $code)', jsonb_build_object('code', ${code}::text))`
    : warningArray;
  const matching =
    sourceLine === undefined
      ? byCode
      : sql`jsonb_path_query_array(${byCode}, '$[*] ? (@.line == $line)', jsonb_build_object('line', ${sourceLine}::bigint))`;
  type Warning = { line: number | null; code: string; message: string };
  const [row] = await tx
    .select({
      accountName: imports.accountName,
      filename: imports.filename,
      importerId: imports.importerId,
      sha256: imports.sha256,
      hasCandidates: sql<boolean>`${imports.warningCandidates} is not null`,
      total: sql<number>`jsonb_array_length(${matching})`,
      // Count across the original receipt. Do not pull off-page warning messages into the API.
      countsByCode: sql<Record<string, number>>`(
        select coalesce(jsonb_object_agg(code, n), '{}'::jsonb)
        from (
          select item->>'code' as code, count(*) as n
          from jsonb_array_elements(${warningArray}) as w(item)
          where jsonb_typeof(item->'code') = 'string'
          group by item->>'code'
        ) as counts
      )`,
      // Join after pagination so only this page’s candidate IDs leave the database.
      entries: sql<[Warning, string[] | null][]>`to_jsonb(array(
        select jsonb_build_array(page.item, candidate.value)
        from (
          select item, position, case when jsonb_typeof(item->'line') = 'number' then (item->>'line')::numeric end as line
          from jsonb_array_elements(${matching}) with ordinality as w(item, position)
          order by line nulls last, position
          limit ${limit} offset ${offset}
        ) as page
        left join jsonb_each(${imports.warningCandidates}) candidate on candidate.key = page.item->>'line'
        order by page.line nulls last, page.position
      ))`,
    })
    .from(imports)
    .where(
      and(eq(imports.tenantId, tenantId), eq(imports.userId, userId), eq(imports.id, importId)),
    );
  if (!row) return undefined;
  const { entries, hasCandidates, ...receipt } = row;
  const candidates = new Map<number, readonly string[]>();
  const data = entries.map(([warning, ids]) => {
    if (warning.line !== null && ids) candidates.set(warning.line, ids);
    return warning;
  });
  return { ...receipt, data, warningCandidates: hasCandidates ? candidates : null };
}

/** Newest first. */
export async function listImports(
  tx: Tx,
  tenantId: string,
  userId: string,
  includeChecksums = false,
): Promise<ImportRow[]> {
  const rows = await tx
    .select({
      id: imports.id,
      ...(includeChecksums && { sha256: imports.sha256 }),
      accountName: imports.accountName,
      filename: imports.filename,
      importerId: imports.importerId,
      stats: imports.stats,
      upserted: importWriteCounts.upserted,
      conflictCount: importWriteCounts.conflictCount,
      hasLocations: sql<boolean>`${importWriteCounts.conflictLocations} is not null`,
      skippedWithdrawalPairs: importWriteCounts.skippedWithdrawalPairs,
      supersededWithdrawalFees: importWriteCounts.supersededWithdrawalFees,
      warningCount,
      createdAt: imports.createdAt,
    })
    .from(imports)
    .leftJoin(
      importWriteCounts,
      and(
        eq(importWriteCounts.tenantId, imports.tenantId),
        eq(importWriteCounts.importId, imports.id),
      ),
    )
    .where(and(eq(imports.tenantId, tenantId), eq(imports.userId, userId)))
    .orderBy(desc(imports.createdAt), desc(imports.id));
  return rows.map(
    ({
      stats,
      upserted,
      conflictCount,
      hasLocations,
      skippedWithdrawalPairs,
      supersededWithdrawalFees,
      createdAt,
      ...r
    }) => ({
      ...r,
      ...(upserted !== null && { upserted }),
      ...(hasLocations && { hasConflictReport: true as const }),
      ...(conflictCount !== null &&
        skippedWithdrawalPairs !== null &&
        supersededWithdrawalFees !== null && {
          writeDetails: { conflictCount, skippedWithdrawalPairs, supersededWithdrawalFees },
        }),
      stats: stats as ImportRow['stats'],
      createdAt: createdAt.toISOString(),
    }),
  );
}

/** Active source movements used to check a derived transfer against the current ledger. */
export async function loadTransferCandidates(
  tx: Tx,
  tenantId: string,
  userId: string,
): Promise<LedgerEvent[]> {
  const rows = await tx
    .select({ payload: events.payload })
    .from(events)
    .where(
      and(
        eq(events.tenantId, tenantId),
        eq(events.userId, userId),
        isNull(events.supersededByImportId),
        inArray(events.kind, ['external_withdrawal', 'external_deposit']),
      ),
    );
  return rows.map((row) => row.payload as LedgerEvent);
}

/** The user's whole normalized ledger, for a calculation. */
export async function loadLedger(tx: Tx, tenantId: string, userId: string): Promise<LedgerEvent[]> {
  return (await loadLedgerWithImports(tx, tenantId, userId)).map((row) => row.event);
}

/** Capture import ownership and the normalized event in the same ordered query. */
export async function loadLedgerWithImports(tx: Tx, tenantId: string, userId: string) {
  const rows = await tx
    .select({ payload: events.payload, importId: events.importId })
    .from(events)
    .where(
      and(
        eq(events.tenantId, tenantId),
        eq(events.userId, userId),
        isNull(events.supersededByImportId),
      ),
    )
    .orderBy(asc(events.occurredAt), asc(events.id));
  return rows.map((row) => ({ event: row.payload as LedgerEvent, importId: row.importId }));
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
