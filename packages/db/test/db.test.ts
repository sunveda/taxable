import type { LedgerEvent } from '@svdt/domain';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addOverride,
  authenticate,
  createApiKey,
  createDatabase,
  createTenant,
  createUser,
  listEarlierSourceEvents,
  listSavedCalculations,
  previousSavedCalculationCursor,
  getImportWarnings,
  listEvents,
  listImports,
  listOverrides,
  loadLedger,
  migrate,
  purgeUser,
  saveImport,
  saveBrokerStatement,
  saveCalculation,
  savePriceSnapshot,
  saveOpeningBalance,
  withoutTenant,
  withTenant,
  type Database,
} from '../src';

const buy = (id: string, timestamp: string, accountId = 'cb'): LedgerEvent => ({
  kind: 'trade',
  id,
  timestamp,
  accountId,
  sent: { asset: 'fiat:USD', quantity: '100' },
  received: { asset: 'BTC', quantity: '0.001' },
});

const file = (s: string) => new TextEncoder().encode(s);

/** The Postgres error behind a failed query (drizzle wraps it as `cause`). */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    const e = err as { message: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message;
  }
  return 'no error';
}

let database: Database;
let tenantA: string;
let tenantB: string;

beforeAll(async () => {
  database = await createDatabase();
  await migrate(database);
  tenantA = await createTenant(database, 'a', 'Tenant A');
  tenantB = await createTenant(database, 'b', 'Tenant B');
}, 30000);
afterAll(() => database.close());

async function newUser(tenantId: string): Promise<string> {
  return withTenant(database, tenantId, async (tx) => (await createUser(tx, tenantId, null))!.id);
}

async function importEvents(
  tenantId: string,
  userId: string,
  accountName: string,
  evs: LedgerEvent[],
  content = 'csv',
) {
  return withTenant(database, tenantId, (tx) =>
    saveImport(tx, {
      tenantId,
      userId,
      accountName,
      content: file(content),
      filename: 'x.csv',
      encoding: 'utf-8',
      importerId: 'test.v1',
      stats: {},
      warnings: [],
      events: evs,
    }),
  );
}

it('pages older unsorted warning receipts by source line with stable ties', async () => {
  const userId = await newUser(tenantA);
  const warnings = [null, 10, 2, 2, 1, null].map((line, index) => ({
    line,
    code: index === 4 ? 'invalid_number' : 'assumption',
    message: String(index),
  }));
  await withTenant(database, tenantA, async (tx) => {
    const { importId } = await saveImport(tx, {
      tenantId: tenantA,
      userId,
      accountName: 'demo',
      filename: 'historical.csv',
      content: file('historical fixture'),
      encoding: 'utf-8',
      importerId: 'kraken.ledgers.csv.v1',
      events: [],
      stats: {},
      warnings,
    });
    expect(
      await getImportWarnings(tx, tenantA, userId, importId, 1, 1, 'assumption', 2),
    ).toMatchObject({
      total: 2,
      countsByCode: { assumption: 5, invalid_number: 1 },
      data: [warnings[3]],
    });
    expect(
      await getImportWarnings(tx, tenantA, userId, importId, 0, 10, undefined, 2),
    ).toMatchObject({
      total: 2,
      data: [warnings[2], warnings[3]],
    });
    expect(await getImportWarnings(tx, tenantA, userId, importId, 1, 4)).toMatchObject({
      total: 6,
      data: [warnings[2], warnings[3], warnings[1], warnings[0]],
    });
    expect(
      await getImportWarnings(tx, tenantA, userId, importId, 2, 4, 'assumption'),
    ).toMatchObject({
      total: 5,
      data: [warnings[1], warnings[0], warnings[5]],
    });
  });
});

describe('migrations', () => {
  it('are idempotent', async () => {
    expect(await migrate(database)).toEqual([]);
  });
});

describe('api keys', () => {
  it('authenticates a valid key and rejects others', async () => {
    const { key, tenantId } = await createApiKey(database, 'a', 'test');
    const caller = await withoutTenant(database, (tx) => authenticate(tx, key));
    expect(caller).toEqual({ tenantId, keyName: 'test' });
    expect(await withoutTenant(database, (tx) => authenticate(tx, key + 'x'))).toBeNull();
    expect(await withoutTenant(database, (tx) => authenticate(tx, 'nope'))).toBeNull();
  });

  it('keeps the key table out of the app role', async () => {
    expect(
      await pgError(withoutTenant(database, (tx) => tx.execute(sql`select * from api_keys`))),
    ).toMatch(/permission denied/);
  });
});

describe('imports and events', () => {
  it('offers receipt links only for entries that remain in the current ledger', async () => {
    const user = await newUser(tenantA);
    const entry = { ...buy('live', '2025-01-01T00:00:00Z'), sourceRef: 'line 2' };
    await importEvents(tenantA, user, 'cb', [entry, { ...entry, id: 'retired' }]);
    const receipt = await importEvents(tenantA, user, 'cb', []);
    await withTenant(database, tenantA, async (tx) => {
      await tx.execute(sql`update svdt.events set superseded_by_import_id = ${receipt.importId}
        where tenant_id = ${tenantA} and user_id = ${user} and id = 'retired'`);
      expect(
        await listEarlierSourceEvents(tx, tenantA, user, 'cb', 'test.v1', receipt, [
          'live',
          'retired',
        ]),
      ).toEqual([{ id: 'live', sourceRef: 'line 2' }]);
    });
  });

  it('stores events, re-normalizes on re-import, and refuses another account’s ids', async () => {
    const user = await newUser(tenantA);
    const first = await importEvents(tenantA, user, 'cb', [
      buy('e1', '2025-01-01T00:00:00Z'),
      buy('e2', '2025-01-02T00:00:00Z'),
    ]);
    expect([first.upserted, first.conflicts]).toEqual([2, []]);

    // Same ids from an improved parser: rewritten in place.
    const changed = { ...buy('e1', '2025-01-01T00:00:00Z'), sourceRef: 'v2' };
    const again = await importEvents(tenantA, user, 'cb', [changed], 'csv v2');
    expect(again.upserted).toBe(1);

    // Same id claimed by a different account: not written.
    const other = await importEvents(tenantA, user, 'kraken', [
      buy('e2', '2025-01-05T00:00:00Z', 'kraken'),
      buy('k1', '2025-01-06T00:00:00Z', 'kraken'),
      buy('k1', '2025-01-06T00:00:00Z', 'kraken'),
    ]);
    // The repeated k1 is caught while deduplicating, before e2 meets the database.
    expect([other.upserted, other.conflicts]).toEqual([1, ['k1', 'e2']]);

    const blocked = await importEvents(tenantA, user, 'other', [changed]);
    const receipts = await withTenant(database, tenantA, (tx) => listImports(tx, tenantA, user));
    expect(receipts.find((row) => row.id === other.importId)?.writeDetails).toEqual({
      conflictCount: 2,
      skippedWithdrawalPairs: 0,
      supersededWithdrawalFees: 0,
    });
    expect(Object.fromEntries(receipts.map((entry) => [entry.id, entry.upserted]))).toEqual({
      [first.importId]: 2,
      [again.importId]: 1,
      [other.importId]: 1,
      [blocked.importId]: 0,
    });

    const ledger = await withTenant(database, tenantA, (tx) => loadLedger(tx, tenantA, user));
    expect(ledger.map((e) => [e.id, e.kind === 'trade' ? e.accountId : null, e.sourceRef])).toEqual(
      [
        ['e1', 'cb', 'v2'],
        ['e2', 'cb', undefined],
        ['k1', 'kraken', undefined],
      ],
    );
  });

  it('pages events by time, then id', async () => {
    const user = await newUser(tenantA);
    await importEvents(tenantA, user, 'cb', [
      buy('b', '2025-01-01T00:00:00Z'),
      buy('a', '2025-01-01T00:00:00Z'),
      buy('c', '2025-01-03T00:00:00Z'),
    ]);
    const page1 = await withTenant(database, tenantA, (tx) =>
      listEvents(tx, tenantA, user, { limit: 2 }),
    );
    expect(page1.map((r) => r.id)).toEqual(['a', 'b']);
    const last = page1[1]!;
    const page2 = await withTenant(database, tenantA, (tx) =>
      listEvents(tx, tenantA, user, { limit: 2, after: last }),
    );
    expect(page2.map((r) => [r.id, r.occurredAt])).toEqual([['c', '2025-01-03T00:00:00.000Z']]);
  });
});

it('preserves unmeasured historical receipts and protects recorded write counts', async () => {
  const user = await newUser(tenantA);
  const { importId } = await importEvents(tenantA, user, 'wallet', []);
  await withTenant(database, tenantA, async (tx) => {
    // Older importers inserted a receipt without recording its write count.
    await tx.execute(sql`insert into svdt.imports
      (tenant_id, user_id, account_name, sha256, encoding, importer_id, filename, stats, warnings)
      select tenant_id, user_id, account_name, sha256, encoding, importer_id, 'legacy.csv', stats, warnings
      from svdt.imports where tenant_id = ${tenantA} and id = ${importId}`);
    const receipts = await listImports(tx, tenantA, user);
    expect(receipts).toHaveLength(2);
    expect(receipts.find((entry) => entry.filename === 'legacy.csv')).not.toHaveProperty(
      'upserted',
    );
    expect(receipts.find((entry) => entry.filename === 'legacy.csv')).not.toHaveProperty(
      'writeDetails',
    );
    expect(receipts.find((entry) => entry.id === importId)).toMatchObject({
      upserted: 0,
      writeDetails: { conflictCount: 0, skippedWithdrawalPairs: 0, supersededWithdrawalFees: 0 },
    });
    // A previous writer populated only the original three columns.
    const legacyId = receipts.find((entry) => entry.filename === 'legacy.csv')!.id;
    await tx.execute(sql`insert into svdt.import_write_counts values (${tenantA}, ${legacyId}, 2)`);
    const legacy = (await listImports(tx, tenantA, user)).find((entry) => entry.id === legacyId);
    expect(legacy?.upserted).toBe(2);
    expect(legacy).not.toHaveProperty('writeDetails');
  });
  const query = sql`select upserted from svdt.import_write_counts where import_id = ${importId}`;
  expect(await withTenant(database, tenantB, (tx) => tx.execute(query))).toMatchObject({
    rows: [],
  });
  expect(
    await pgError(
      withTenant(database, tenantA, (tx) =>
        tx.execute(sql`update svdt.import_write_counts set upserted=1 where import_id=${importId}`),
      ),
    ),
  ).toMatch(/permission denied/);
  await withTenant(database, tenantA, (tx) => purgeUser(tx, user));
  expect(await database.db.execute(query)).toMatchObject({ rows: [] });
});

describe('tenant isolation (RLS)', () => {
  it('hides other tenants’ rows even without a tenant filter in the query', async () => {
    const user = await newUser(tenantA);
    await importEvents(tenantA, user, 'cb', [buy('iso-1', '2025-01-01T00:00:00Z')]);
    const count = (tenantId: string, table: string) =>
      withTenant(database, tenantId, async (tx) => {
        const r = (await tx.execute(
          sql.raw(`select count(*)::int as n from ${table} where user_id = '${user}'`),
        )) as unknown as { rows: { n: number }[] };
        return r.rows[0]!.n;
      });
    expect(await count(tenantA, 'events')).toBe(1);
    expect(await count(tenantB, 'events')).toBe(0);
    expect(await count(tenantB, 'imports')).toBe(0);
  });

  it('refuses writes into another tenant', async () => {
    const user = await newUser(tenantA);
    expect(
      await pgError(
        withTenant(database, tenantB, (tx) =>
          tx.execute(sql`insert into users (tenant_id, external_ref) values (${tenantA}, 'x')`),
        ),
      ),
    ).toMatch(/row-level security/);
    // B can't attach data to A's user either.
    await expect(importEvents(tenantB, user, 'cb', [])).rejects.toThrow();
  });

  it('sees nothing without a tenant context', async () => {
    const r = (await withoutTenant(database, (tx) =>
      tx.execute(sql`select count(*)::int as n from users`),
    )) as unknown as { rows: { n: number }[] };
    expect(r.rows[0]!.n).toBe(0);
  });
});

describe('overrides', () => {
  it('are append-only for the app role', async () => {
    const user = await newUser(tenantA);
    const o = await withTenant(database, tenantA, (tx) =>
      addOverride(tx, {
        tenantId: tenantA,
        userId: user,
        eventId: 'e1',
        author: 'test',
        note: null,
        action: { type: 'set_cost_basis', costBasis: '1' },
      }),
    );
    expect(
      await pgError(
        withTenant(database, tenantA, (tx) =>
          tx.execute(sql`update overrides set note = 'x' where id = ${o.id}`),
        ),
      ),
    ).toMatch(/permission denied/);
    expect(
      await pgError(
        withTenant(database, tenantA, (tx) =>
          tx.execute(sql`delete from overrides where id = ${o.id}`),
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it('list oldest first, in insertion order even within one transaction', async () => {
    const user = await newUser(tenantA);
    const ids = await withTenant(database, tenantA, async (tx) => {
      const out: string[] = [];
      for (const n of ['1', '2', '3']) {
        const o = await addOverride(tx, {
          tenantId: tenantA,
          userId: user,
          eventId: 'e1',
          author: 'test',
          note: null,
          action: { type: 'set_cost_basis', costBasis: n },
        });
        out.push(o.id);
      }
      return out;
    });
    const listed = await withTenant(database, tenantA, (tx) => listOverrides(tx, tenantA, user));
    expect(listed.map((o) => o.id)).toEqual(ids);
    expect(listed[0]!.createdAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
  });
});

describe('purge', () => {
  it('deletes every layer of a user, and only that user', async () => {
    const gone = await newUser(tenantA);
    const kept = await newUser(tenantA);
    await importEvents(tenantA, gone, 'cb', [buy('p1', '2025-01-01T00:00:00Z')], 'only-gone');
    await importEvents(tenantA, kept, 'cb', [buy('p2', '2025-01-01T00:00:00Z')], 'shared');
    await importEvents(tenantA, gone, 'cb', [buy('p3', '2025-01-01T00:00:00Z')], 'shared');
    await withTenant(database, tenantA, (tx) =>
      addOverride(tx, {
        tenantId: tenantA,
        userId: gone,
        eventId: 'p1',
        author: 't',
        note: null,
        action: {},
      }),
    );

    expect(await withTenant(database, tenantB, (tx) => purgeUser(tx, gone))).toBe(false);
    expect(await withTenant(database, tenantA, (tx) => purgeUser(tx, gone))).toBe(true);

    const blobs = (await database.db.execute(
      sql`select encode(content, 'escape') as c from svdt.raw_blobs where tenant_id = ${tenantA} order by 1`,
    )) as unknown as { rows: { c: string }[] };
    // The blob only `gone` used is deleted; the one `kept` also imported survives.
    expect(blobs.rows.map((r) => r.c)).not.toContain('only-gone');
    expect(blobs.rows.map((r) => r.c)).toContain('shared');
    for (const table of ['users', 'accounts', 'imports', 'events', 'overrides']) {
      const col = table === 'users' ? 'id' : 'user_id';
      const r = (await database.db.execute(
        sql.raw(`select count(*)::int as n from svdt.${table} where ${col} = '${gone}'`),
      )) as unknown as { rows: { n: number }[] };
      expect([table, r.rows[0]!.n]).toEqual([table, 0]);
    }
    expect(await withTenant(database, tenantA, (tx) => loadLedger(tx, tenantA, kept))).toHaveLength(
      1,
    );
  });
});

describe('hosted-platform roles (e.g. Supabase anon/authenticated/service_role)', () => {
  const ROLES = ['anon', 'authenticated', 'service_role'];

  it('get no access to anything we create, even with permissive default privileges', async () => {
    // A fresh database set up like the most permissive hosted platform: its roles exist and
    // are granted everything created from now on, in every schema.
    const hosted = await createDatabase();
    try {
      await hosted.exec(
        ROLES.map((r) => `CREATE ROLE ${r} NOLOGIN;`).join('\n') +
          `ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO ${ROLES.join(', ')};
           ALTER DEFAULT PRIVILEGES GRANT ALL ON SEQUENCES TO ${ROLES.join(', ')};
           ALTER DEFAULT PRIVILEGES GRANT ALL ON FUNCTIONS TO ${ROLES.join(', ')};
           ALTER DEFAULT PRIVILEGES GRANT ALL ON SCHEMAS TO ${ROLES.join(', ')};`,
      );
      await migrate(hosted);

      const rows = async <T>(q: ReturnType<typeof sql>) =>
        ((await hosted.db.execute(q)) as unknown as { rows: T[] }).rows;
      // Nothing of ours in `public`, which platforms expose as a web API.
      expect(await rows(sql`select tablename from pg_tables where schemaname = 'public'`)).toEqual(
        [],
      );
      expect(
        await rows(sql`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public'`),
      ).toEqual([]);

      const grants = await rows<{ role: string; object: string }>(sql`
        select r.rolname as role, c.relname as object
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
          cross join pg_roles r
         where n.nspname = 'svdt' and c.relkind in ('r', 'S', 'v', 'm')
           and r.rolname in ('anon', 'authenticated', 'service_role')
           and (has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE')
                or (c.relkind = 'S' and has_sequence_privilege(r.oid, c.oid, 'USAGE')))
        union all
        select r.rolname, p.proname
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          cross join pg_roles r
         where n.nspname = 'svdt' and r.rolname in ('anon', 'authenticated', 'service_role')
           and has_function_privilege(r.oid, p.oid, 'EXECUTE')
        union all
        select r.rolname, 'schema svdt' from pg_roles r
         where r.rolname in ('anon', 'authenticated', 'service_role')
           and has_schema_privilege(r.oid, 'svdt', 'USAGE')`);
      expect(grants).toEqual([]);

      // And for real: as `anon`, nothing is reachable.
      for (const q of [
        'select * from svdt.api_keys',
        'select * from svdt.events',
        "select * from svdt.authenticate('x')",
      ]) {
        expect(
          await pgError(
            hosted.db.transaction(async (tx) => {
              await tx.execute(sql`set local role anon`);
              await tx.execute(sql.raw(q));
            }),
          ),
        ).toMatch(/permission denied/);
      }
    } finally {
      await hosted.close();
    }
  }, 30000);

  it('cannot read API key hashes even if granted the table directly', async () => {
    const r = (await database.db.execute(sql`
      select relrowsecurity as rls from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'svdt' and c.relname = 'api_keys'`)) as unknown as {
      rows: { rls: boolean }[];
    };
    // RLS with no policy: any non-owner role sees zero rows.
    expect(r.rows[0]!.rls).toBe(true);
  });
});

describe('broker snapshot storage', () => {
  it('restricts raw bytes with RLS and removes them on user deletion', async () => {
    const userId = await newUser(tenantA);
    const content = file('synthetic,source\r\n');
    const saved = await withTenant(database, tenantA, (tx) =>
      saveBrokerStatement(tx, {
        tenantId: tenantA,
        userId,
        accountName: 'a',
        taxYear: 2026,
        content,
        lines: [
          {
            kind: 'sale',
            sourceLine: 2,
            asset: 'BTC',
            quantity: '1',
            dateSold: '2026-09-14',
            dateAcquired: null,
            proceeds: '100',
            costBasis: null,
            coverage: 'unknown',
            basisReported: null,
          },
        ],
      }),
    );
    const id = saved!.statement.id;
    // These queries deliberately omit the tenant predicate to exercise the database policy itself.
    const query = sql`select encode(content,'hex') as bytes from svdt.broker_statements where id=${id}`;
    expect(await withTenant(database, tenantA, (tx) => tx.execute(query))).toMatchObject({
      rows: [{ bytes: Buffer.from(content).toString('hex') }],
    });
    expect(await withTenant(database, tenantB, (tx) => tx.execute(query))).toMatchObject({
      rows: [],
    });
    expect(
      await pgError(
        withTenant(database, tenantA, (tx) =>
          tx.execute(sql`update svdt.broker_statements set lines='[]' where id=${id}`),
        ),
      ),
    ).toMatch(/permission denied/);
    await withTenant(database, tenantA, (tx) => purgeUser(tx, userId));
    expect(await database.db.execute(query)).toMatchObject({ rows: [] });
  });
});

describe('stored market prices', () => {
  it('isolates immutable snapshots under RLS and cascades deletion with their owner', async () => {
    const userId = await newUser(tenantA);
    const id = 'a'.repeat(64);
    await withTenant(database, tenantA, (tx) =>
      savePriceSnapshot(tx, tenantA, userId, id, [
        {
          asset: 'ETH',
          currency: 'USD',
          timestamp: '2025-04-01T00:00:00.000Z',
          source: 'fixture',
          unitPrice: '1',
        },
      ]),
    );
    const query = sql`select id from svdt.price_snapshots where id=${id}`;
    expect(await withTenant(database, tenantA, (tx) => tx.execute(query))).toMatchObject({
      rows: [{ id }],
    });
    expect(await withTenant(database, tenantB, (tx) => tx.execute(query))).toMatchObject({
      rows: [],
    });
    expect(
      await pgError(
        withTenant(database, tenantA, (tx) =>
          tx.execute(sql`update svdt.price_snapshots set quotes='[]' where id=${id}`),
        ),
      ),
    ).toMatch(/permission denied/);
    await withTenant(database, tenantA, (tx) => purgeUser(tx, userId));
    expect(await database.db.execute(query)).toMatchObject({ rows: [] });
  });
});

describe('stored opening balances', () => {
  it('enforces tenant isolation and immutability in Postgres and purges only the selected user', async () => {
    const user = await newUser(tenantA),
      other = await newUser(tenantB);
    const id = 'b'.repeat(64);
    const position = {
      accountId: 'test',
      asset: 'ETH',
      asOf: '2025-01-01T10:00:00Z',
      lots: [{ acquiredAt: '2024-01-01T10:00:00Z', quantity: '1', costBasis: '10' }],
    };
    for (const [tenant, owner] of [
      [tenantA, user],
      [tenantB, other],
    ] as const)
      await withTenant(database, tenant, (tx) =>
        saveOpeningBalance(tx, tenant, owner, id, 'USD', [position]),
      );
    const query = sql`select user_id from svdt.opening_balances where id=${id}`;
    expect(await withTenant(database, tenantA, (tx) => tx.execute(query))).toMatchObject({
      rows: [{ user_id: user }],
    });
    expect(
      await pgError(
        withTenant(database, tenantA, (tx) =>
          tx.execute(sql`update svdt.opening_balances set currency='JPY' where id=${id}`),
        ),
      ),
    ).toMatch(/permission denied/);
    await withTenant(database, tenantA, (tx) => purgeUser(tx, user));
    expect(await database.db.execute(query)).toMatchObject({ rows: [{ user_id: other }] });
  });
});

it('locates a previous saved page at a sub-millisecond boundary within one owner', async () => {
  const userId = await newUser(tenantA);
  const other = await newUser(tenantA);
  const id = (i: number) => i.toString(16).padStart(64, '0');
  await withTenant(database, tenantA, async (tx) => {
    // IDs decrease as the save time increases. Every timestamp serializes to the same millisecond.
    for (let i = 1; i <= 55; i++) {
      const at = '2026-12-30T12:00:00.000' + String(56 - i).padStart(3, '0') + 'Z';
      await tx.execute(sql`insert into svdt.saved_calculations (tenant_id,user_id,id,jurisdiction,tax_year,saved_at,report_json)
        values (${tenantA},${i === 3 ? other : userId},${id(i)},'us',2025,${at},'{}')`);
    }
    const back = (i: number, order: 'oldest' | 'newest') =>
      previousSavedCalculationCursor(tx, tenantA, userId, id(i), { order });
    expect(await back(53, 'newest')).toBe(id(2));
    expect(await back(2, 'oldest')).toBe(id(53));
    expect(await back(3, 'oldest')).toBeUndefined();
    expect(await back(56, 'newest')).toBeUndefined();
    expect(await back(51, 'newest')).toBeUndefined();
  });
});

it('orders saved reports using the original microseconds and the scoped cursor', async () => {
  const userId = await newUser(tenantA);
  const other = await newUser(tenantA);
  const ids = ['a', 'b', 'c', 'd'].map((letter) => letter.repeat(64));
  await withTenant(database, tenantA, async (tx) => {
    for (const [i, id] of ids.entries()) {
      const at = '2026-12-30T12:00:00.00000' + (i === 0 ? 2 : 1) + 'Z';
      await tx.execute(sql`insert into svdt.saved_calculations (tenant_id,user_id,id,jurisdiction,tax_year,saved_at,report_json)
        values (${tenantA},${i === 3 ? other : userId},${id},'us',2025,${at},'{}')`);
    }
    const page = async (order: 'oldest' | 'newest', cursor?: string) =>
      (await listSavedCalculations(tx, tenantA, userId, cursor, { order })).map((row) => row.id);
    expect(await page('newest')).toEqual([ids[0], ids[2], ids[1]]);
    expect(await page('newest', ids[0])).toEqual([ids[2], ids[1]]);
    expect(await page('oldest', ids[1])).toEqual([ids[2], ids[0]]);
    expect(await page('oldest', ids[3])).toEqual([]);
    expect(await page('newest', '0'.repeat(64))).toEqual([]);
  });
});

it('derives the stored report zone from the archived bytes and never recomputes it on list reads', async () => {
  const userId = await newUser(tenantA);
  const data = { tenantId: tenantA, userId, jurisdiction: 'us' as const, taxYear: 2025 };
  const id = 'a'.repeat(64);
  const reportJson = '{ "timeZone" : "America/New_York", "other": {"timeZone":"UTC"} }';
  const save = (key: string, raw: string) =>
    withTenant(database, tenantA, (tx) =>
      saveCalculation(tx, { ...data, id: key, reportJson: raw }),
    );
  await save(id, reportJson);
  await save(id, '{"timeZone":"UTC"}');
  await save('b'.repeat(64), 'broken');
  await save('c'.repeat(64), '{"timeZone":["UTC"]}');
  const original = await database.db.execute(
    sql`select report_json, recorded_zone from svdt.saved_calculations where user_id=${userId} and id=${id}`,
  );
  expect(original).toMatchObject({
    rows: [{ report_json: reportJson, recorded_zone: 'America/New_York' }],
  });
  expect(
    await pgError(
      withTenant(database, tenantA, (tx) =>
        tx.execute(sql`
    insert into svdt.saved_calculations (tenant_id,user_id,id,jurisdiction,tax_year,report_json,recorded_zone)
    values (${tenantA},${userId},${'d'.repeat(64)},'us',2025,'{}','UTC')`),
      ),
    ),
  ).toMatch(/non-DEFAULT value|generated column/);
  // Deprive the reader of execution rights to prove even NULL entries need no JSON lookup.
  await database.exec('REVOKE EXECUTE ON FUNCTION svdt.saved_report_zone(text) FROM svdt_app');
  try {
    const list = (tenant: string, cursor?: string) =>
      withTenant(database, tenant, (tx) => listSavedCalculations(tx, tenant, userId, cursor));
    expect((await list(tenantA)).map((row) => row.timeZone)).toEqual([
      'America/New_York',
      null,
      null,
    ]);
    expect((await list(tenantA, id)).map((row) => row.timeZone)).toEqual([null, null]);
    expect(await list(tenantB)).toEqual([]);
  } finally {
    await database.exec('GRANT EXECUTE ON FUNCTION svdt.saved_report_zone(text) TO svdt_app');
  }
});

it('maintains immutable saved report rows under RLS and removes them on user purge', async () => {
  const userId = await newUser(tenantA);
  const id = 'd'.repeat(64);
  const data = {
    tenantId: tenantA,
    userId,
    id,
    jurisdiction: 'jp' as const,
    taxYear: 2025,
    reportJson: '{"original":true}',
  };
  await withTenant(database, tenantA, (tx) => saveCalculation(tx, data));
  const query = sql`select report_json from svdt.saved_calculations where user_id=${userId}`;
  expect(await withTenant(database, tenantB, (tx) => tx.execute(query))).toMatchObject({
    rows: [],
  });
  expect(
    await pgError(
      withTenant(database, tenantA, (tx) =>
        tx.execute(
          sql`update svdt.saved_calculations set report_json='{}' where user_id=${userId}`,
        ),
      ),
    ),
  ).toMatch(/permission denied/);
  await withTenant(database, tenantA, (tx) => purgeUser(tx, userId));
  expect(await database.db.execute(query)).toMatchObject({ rows: [] });
});
