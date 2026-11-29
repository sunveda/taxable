import { hash } from 'node:crypto';
import * as importers from '@svdt/importers';
import { krakenCsvHeader, krakenCsvRow } from '../src/kraken/snapshot-format';
import { createApiKey, createDatabase, createTenant, migrate, type Database } from '@svdt/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';

/** End-to-end through HTTP, against an in-memory Postgres (PGlite) with RLS on. */
let database: Database;
let app: ReturnType<typeof createApp>;
let keyA: string;
let keyB: string;

beforeAll(async () => {
  database = await createDatabase();
  await migrate(database);
  await createTenant(database, 'partner-b', 'Partner B');
  keyA = (await createApiKey(database, 'direct', 'test-a')).key;
  keyB = (await createApiKey(database, 'partner-b', 'test-b')).key;
  app = createApp(database);
});
afterAll(() => database.close());

const call = (
  method: string,
  path: string,
  opts: { key?: string | null; json?: unknown; body?: string; type?: string } = {},
) => {
  const headers: Record<string, string> = {};
  const key = opts.key === undefined ? keyA : opts.key;
  if (key) headers['authorization'] = `Bearer ${key}`;
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.body !== undefined) {
    headers['content-type'] = opts.type ?? 'text/csv';
    body = opts.body;
  }
  return app.request(path, { method, headers, ...(body !== undefined ? { body } : {}) });
};

const newUser = async (key = keyA): Promise<string> => {
  const res = await call('POST', '/v1/users', { key, json: {} });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
};

// A purchase, a sale, and BTC sent to an unconnected wallet.
const CSV = `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id
2025-01-02T10:00:00Z,trade,USD,1000,BTC,0.02,USD,5,t1
2025-06-01T10:00:00Z,trade,BTC,0.01,USD,900,,,t2
2025-07-01T10:00:00Z,withdrawal,BTC,0.01,,,,,t3
`;

const importCsv = (userId: string, csv = CSV, account = 'coinbase', key = keyA) =>
  call('POST', `/v1/users/${userId}/imports?account=${account}&filename=history.csv`, {
    key,
    body: csv,
  });

interface Calc {
  disposals: { gain: string }[];
  issues: { kind: string; eventIds: string[]; suggestedResolution?: { override: unknown } }[];
  overrides: { status: string }[];
  summary: { shortTerm: { gain: string } };
}

const calculate = async (userId: string, key = keyA): Promise<Calc> => {
  const res = await call('POST', `/v1/users/${userId}/calculations`, {
    key,
    json: { jurisdiction: 'us', taxYear: 2025 },
  });
  expect(res.status).toBe(200);
  return (await res.json()) as Calc;
};

describe('meta', () => {
  it('serves health and an OpenAPI 3.1 document without auth', async () => {
    expect(await (await call('GET', '/v1/health', { key: null })).json()).toEqual({ ok: true });
    const doc = (await (await call('GET', '/v1/openapi.json', { key: null })).json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/v1/users',
        '/v1/users/{userId}/imports',
        '/v1/users/{userId}/overrides',
        '/v1/users/{userId}/calculations',
      ]),
    );
  });
});

describe('auth', () => {
  it('rejects missing and wrong keys', async () => {
    expect((await call('POST', '/v1/users', { key: null, json: {} })).status).toBe(401);
    expect((await call('POST', '/v1/users', { key: 'svdt_wrong', json: {} })).status).toBe(401);
  });

  it("can't see another tenant's users", async () => {
    const userId = await newUser(keyA);
    expect((await call('GET', `/v1/users/${userId}`, { key: keyB })).status).toBe(404);
    expect((await importCsv(userId, CSV, 'coinbase', keyB)).status).toBe(404);
    expect((await call('DELETE', `/v1/users/${userId}`, { key: keyB })).status).toBe(404);
    expect((await call('GET', `/v1/users/${userId}`, { key: keyA })).status).toBe(200);
  });
});

describe('import → fix queue → override → recalculate', () => {
  it('runs the whole loop', async () => {
    const userId = await newUser();

    const imp = await importCsv(userId);
    expect(imp.status).toBe(201);
    expect(await imp.json()).toMatchObject({
      importer: { id: 'svdt.canonical.v1', status: 'verified' },
      stats: { rows: 3, imported: 3 },
      upserted: 3,
      conflicts: [],
    });

    // Re-importing the same file is idempotent.
    expect(((await (await importCsv(userId)).json()) as { upserted: number }).upserted).toBe(3);
    const page = (await (await call('GET', `/v1/users/${userId}/events`)).json()) as {
      data: { id: string }[];
    };
    // Importers namespace ids by format and account, so accounts can't collide.
    expect(page.data.map((e) => e.id)).toEqual(
      ['t1', 't2', 't3'].map((t) => `canonical:coinbase:${t}`),
    );

    const before = await calculate(userId);
    expect(before.disposals.map((d) => d.gain)).toEqual(['397.5']);
    const issue = before.issues.find((i) => i.kind === 'unmatched_withdrawal')!;
    expect(issue.suggestedResolution).toBeDefined();

    // Apply the suggested resolution as-is.
    const posted = await call('POST', `/v1/users/${userId}/overrides`, {
      json: { ...(issue.suggestedResolution!.override as object), note: 'my ledger' },
    });
    expect(posted.status).toBe(201);
    expect(await posted.json()).toMatchObject({
      eventId: 'canonical:coinbase:t3',
      author: 'key:test-a',
    });

    const after = await calculate(userId);
    expect(after.issues.filter((i) => i.kind === 'unmatched_withdrawal')).toEqual([]);
    expect(after.overrides.map((o) => o.status)).toEqual(['applied']);

    // Reclassify as spent: a later override wins, and the gain appears.
    await call('POST', `/v1/users/${userId}/overrides`, {
      json: {
        eventId: 'canonical:coinbase:t3',
        action: { type: 'classify_withdrawal', as: 'spent', proceeds: '1000' },
      },
    });
    const spent = await calculate(userId);
    expect(spent.overrides.map((o) => o.status)).toEqual(['superseded', 'applied']);
    expect(spent.disposals.map((d) => d.gain)).toEqual(['397.5', '497.5']);
    expect(spent.summary.shortTerm.gain).toBe('895');

    const list = (await (await call('GET', `/v1/users/${userId}/overrides`)).json()) as {
      data: unknown[];
    };
    expect(list.data).toHaveLength(2);
  });

  it('matches transfers between the user’s accounts before calculating', async () => {
    const userId = await newUser();
    await importCsv(
      userId,
      `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id
2025-01-02T10:00:00Z,trade,USD,1000,BTC,0.02,b1
2025-03-01T10:00:00Z,withdrawal,BTC,0.02,,,w1
`,
    );
    await importCsv(
      userId,
      `timestamp,type,received_asset,received_quantity,id
2025-03-01T11:00:00Z,deposit,BTC,0.0199,d1
`,
      'ledger',
    );
    const res = await call('POST', `/v1/users/${userId}/calculations`, {
      json: { jurisdiction: 'us', taxYear: 2025 },
    });
    const body = (await res.json()) as Calc & { transferMatches: unknown[] };
    expect(body.transferMatches).toEqual([
      {
        withdrawalId: 'canonical:coinbase:w1',
        depositId: 'canonical:ledger:d1',
        transferId: 'transfer:canonical:coinbase:w1>canonical:ledger:d1',
      },
    ]);
    expect(body.issues.map((i) => i.kind)).not.toContain('unmatched_withdrawal');

    // The matched transfer is a valid override target; a made-up one is not.
    const transferId = 'transfer:canonical:coinbase:w1>canonical:ledger:d1';
    const price = { type: 'set_unit_price', asset: 'BTC', unitPrice: '50000' };
    expect(
      (
        await call('POST', `/v1/users/${userId}/overrides`, {
          json: { eventId: transferId, action: price },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call('POST', `/v1/users/${userId}/overrides`, {
          json: { eventId: 'transfer:canonical:coinbase:w1>nope', action: price },
        })
      ).status,
    ).toBe(422);

    const imports = (await (await call('GET', `/v1/users/${userId}/imports`)).json()) as {
      data: { accountName: string; stats: { imported: number } }[];
    };
    expect(imports.data.map((i) => [i.accountName, i.stats.imported])).toEqual([
      ['ledger', 1],
      ['coinbase', 2],
    ]);
  });
});

describe('validation and errors', () => {
  it('rejects bad input with 400 and a readable message', async () => {
    const userId = await newUser();
    const res = await call('POST', `/v1/users/${userId}/overrides`, {
      json: { eventId: 't1', action: { type: 'set_cost_basis', costBasis: '-1' } },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(
      /costBasis/,
    );
    expect((await call('GET', '/v1/users/not-a-uuid')).status).toBe(400);
    expect((await importCsv(userId, CSV, 'bad account!')).status).toBe(400);
    expect((await call('GET', `/v1/users/${userId}/events?cursor=zzz`)).status).toBe(400);
  });

  it('refuses an override for an unknown event', async () => {
    const userId = await newUser();
    const res = await call('POST', `/v1/users/${userId}/overrides`, {
      json: { eventId: 'nope', action: { type: 'classify_withdrawal', as: 'own_wallet' } },
    });
    expect(res.status).toBe(422);
  });

  it('reports an unknown file format and an unsupported tax year as 422', async () => {
    const userId = await newUser();
    expect((await importCsv(userId, 'a,b\n1,2\n')).status).toBe(422);
    const res = await call('POST', `/v1/users/${userId}/calculations`, {
      json: { jurisdiction: 'jp', taxYear: 2030 },
    });
    expect(res.status).toBe(422);
  });

  it('rejects an unknown time zone as 400, and accepts a real one', async () => {
    const userId = await newUser();
    await importCsv(userId);
    const calc = (timeZone: string) =>
      call('POST', `/v1/users/${userId}/calculations`, {
        json: { jurisdiction: 'us', taxYear: 2025, timeZone },
      });
    expect((await calc('not/a-zone')).status).toBe(400);
    const ok = await calc('America/Los_Angeles');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { timeZone: string }).timeZone).toBe('America/Los_Angeles');
  });

  it('enforces unique externalRef per tenant', async () => {
    const ref = { externalRef: 'partner-user-1' };
    expect((await call('POST', '/v1/users', { json: ref })).status).toBe(201);
    expect((await call('POST', '/v1/users', { json: ref })).status).toBe(409);
    // Another tenant may use the same ref.
    expect((await call('POST', '/v1/users', { key: keyB, json: ref })).status).toBe(201);
  });
});

describe('deletion', () => {
  it('purges the user and everything they imported', async () => {
    const userId = await newUser();
    await importCsv(userId);
    expect((await call('DELETE', `/v1/users/${userId}`)).status).toBe(204);
    expect((await call('GET', `/v1/users/${userId}`)).status).toBe(404);
    expect((await call('GET', `/v1/users/${userId}/events`)).status).toBe(404);
    expect((await call('DELETE', `/v1/users/${userId}`)).status).toBe(404);
  });
});

describe('full Kraken snapshot reconciliation', () => {
  const snapshot = (...rows: [string, string][]) =>
    [
      krakenCsvHeader,
      ...rows.map(([id, qty]) =>
        krakenCsvRow([
          id,
          id,
          '2025-02-03T00:00:00.000Z',
          'deposit',
          '',
          'currency',
          'XXBT',
          qty,
          '0',
          qty,
        ]),
      ),
      '',
    ].join('\n');
  const reconcile = (
    userId: string,
    csv: string,
    params: Record<string, string> = {},
    key = keyA,
  ) =>
    call(
      'POST',
      `/v1/users/${userId}/imports/kraken-reconciliation?` +
        new URLSearchParams({ account: 'spot', sha256: hash('sha256', csv), ...params }),
      { key, body: csv, type: 'text/csv' },
    );
  const ids = async (userId: string) =>
    (
      (await (await call('GET', `/v1/users/${userId}/events`)).json()) as { data: { id: string }[] }
    ).data
      .map((row) => row.id)
      .sort();

  it('previews, applies and replays an exact account-scoped correction without losing source history', async () => {
    const user = await newUser();
    const before = snapshot(['gone', '1'], ['correct', '2'], ['keep', '3']);
    const after = snapshot(['keep', '3'], ['correct', '4'], ['new', '1']);
    expect((await importCsv(user, before, 'spot')).status).toBe(201);
    await importCsv(user, before, 'unrelated');
    await importCsv(user, CSV, 'spot'); // A different importer shares the named account.
    const startIds = await ids(user);
    const override = await call('POST', `/v1/users/${user}/overrides`, {
      json: { eventId: 'kraken:spot:gone', action: { type: 'set_cost_basis', costBasis: '50' } },
    });
    expect(override.status).toBe(201);
    const preview = (await (await reconcile(user, after, { limit: '1' })).json()) as {
      reviewId: string;
      totalChanges: number;
      changes: { id: string }[];
    };
    expect(preview).toMatchObject({
      status: 'preview',
      counts: { added: 1, corrected: 1, retired: 1, unchanged: 1 },
      totalChanges: 3,
      changes: [
        {
          kind: 'corrected',
          before: { received: { quantity: '2' } },
          after: { received: { quantity: '4' } },
        },
      ],
    });
    expect(await ids(user)).toEqual(startIds);
    const later = await (await reconcile(user, after, { offset: '1' })).json();
    expect(later).toMatchObject({
      reviewId: preview.reviewId,
      changes: [
        { kind: 'retired', id: 'kraken:spot:gone' },
        { kind: 'added', id: 'kraken:spot:new' },
      ],
    });
    const applied = await (await reconcile(user, after, { reviewId: preview.reviewId })).json();
    expect(applied).toMatchObject({ status: 'applied', counts: { retired: 1 } });
    expect(await ids(user)).toEqual(
      startIds.map((id) => (id === 'kraken:spot:gone' ? 'kraken:spot:new' : id)).sort(),
    );
    expect((await calculate(user)).overrides).toMatchObject([{ status: 'event_not_found' }]);
    expect(await (await reconcile(user, after, { reviewId: preview.reviewId })).json()).toEqual(
      applied,
    );
    const receiptPath = (u: string) =>
      `/v1/users/${u}/imports/${(applied as { importId: string }).importId}/kraken-reconciliation?offset=1&limit=1`;
    const receipt = await call('GET', receiptPath(user));
    expect(receipt.status).toBe(200);
    const audit = await receipt.json();
    expect(audit).toMatchObject({
      reviewId: preview.reviewId,
      changes: [{ id: 'kraken:spot:gone', kind: 'retired', previousImportId: expect.any(String) }],
    });
    expect((await call('GET', receiptPath(user), { key: keyB })).status).toBe(404);
    expect((await call('GET', receiptPath(await newUser()))).status).toBe(404);
    const imports = (await (await call('GET', `/v1/users/${user}/imports`)).json()) as {
      data: { id: string; createdAt: string; hasKrakenReceipt: boolean }[];
    };
    expect(imports.data).toHaveLength(4);
    expect(imports.data.map((i) => i.hasKrakenReceipt)).toEqual([true, false, false, false]);
    expect(imports.data[0]).toMatchObject({
      id: (applied as { importId: string }).importId,
      createdAt: (audit as { createdAt: string }).createdAt,
    });
    await importCsv(user, before, 'spot');
    expect(await ids(user)).toContain('kraken:spot:gone');
    expect(await (await call('GET', receiptPath(user))).json()).toEqual(audit);
    expect((await calculate(user)).overrides).toMatchObject([{ status: 'applied' }]);
    expect(await (await reconcile(user, after, { reviewId: preview.reviewId })).json()).toEqual(
      applied,
    );
    expect(await ids(user)).toContain('kraken:spot:gone');
  });

  it('returns an applied receipt on retry without depending on the current importer', async () => {
    const user = await newUser(),
      file = snapshot(['saved', '1']);
    const { reviewId } = (await (await reconcile(user, file)).json()) as { reviewId: string };
    const receipt = await (await reconcile(user, file, { reviewId })).json();
    const parser = vi.spyOn(importers, 'importCsv').mockImplementation(() => {
      throw new Error('Parser changed after the import');
    });
    try {
      const replay = await reconcile(user, file, { reviewId });
      expect(replay.status).toBe(200);
      expect(await replay.json()).toEqual(receipt);
      expect(parser).not.toHaveBeenCalled();
      expect(
        (
          await reconcile(user, snapshot(['changed', '2']), {
            reviewId,
            sha256: hash('sha256', file),
          })
        ).status,
      ).toBe(422);
    } finally {
      parser.mockRestore();
    }
  });

  it('recomputes a report after a sale is removed and restores it on ordinary re-import', async () => {
    const user = await newUser();
    const trade = (id: string, time: string, asset: string, qty: string) =>
      krakenCsvRow([id + asset, id, time, 'trade', '', 'currency', asset, qty, '0', '0']);
    const buy = [
      trade('buy', '2025-01-01T00:00:00.000Z', 'ZUSD', '-100'),
      trade('buy', '2025-01-01T00:00:00.000Z', 'XXBT', '1'),
    ];
    const sell = [
      trade('sell', '2025-04-01T00:00:00.000Z', 'XXBT', '-1'),
      trade('sell', '2025-04-01T00:00:00.000Z', 'ZUSD', '140'),
    ];
    const first = [krakenCsvHeader, ...buy, ...sell, ''].join('\n'),
      next = [krakenCsvHeader, ...buy, ''].join('\n');
    await importCsv(user, first, 'spot');
    expect((await calculate(user)).disposals.map((d) => d.gain)).toEqual(['40']);
    const { reviewId } = (await (await reconcile(user, next)).json()) as { reviewId: string };
    const receipts = await Promise.all([
      reconcile(user, next, { reviewId }),
      reconcile(user, next, { reviewId }),
    ]);
    expect(receipts.map((r) => r.status)).toEqual([200, 200]);
    expect(await receipts[0]!.json()).toEqual(await receipts[1]!.json());
    expect((await calculate(user)).disposals).toEqual([]);
    await importCsv(user, first, 'spot');
    expect((await calculate(user)).disposals.map((d) => d.gain)).toEqual(['40']);
  });

  it('rejects stale, foreign, malformed and digest-mismatched inputs; accepts an explicitly reviewed empty snapshot', async () => {
    const user = await newUser(),
      other = await newUser();
    const one = snapshot(['value', '1']),
      empty = snapshot();
    await importCsv(user, one, 'spot');
    const { reviewId } = (await (await reconcile(user, empty)).json()) as { reviewId: string };
    await importCsv(user, one, 'spot');
    expect((await reconcile(user, empty, { reviewId })).status).toBe(409);
    expect((await reconcile(user, empty, {}, keyB)).status).toBe(404);
    expect((await reconcile(other, empty, { reviewId })).status).toBe(409);
    expect((await reconcile(user, one, { sha256: '0'.repeat(64) })).status).toBe(422);
    expect((await reconcile(user, one.slice(0, -4))).status).toBe(422);
    expect((await reconcile(user, '')).status).toBe(422);
    expect((await reconcile(user, snapshot(['x', '1'], ['x', '2']))).status).toBe(422);
    expect(await ids(user)).toEqual(['kraken:spot:value']);
    const latest = (await (await reconcile(user, empty)).json()) as { reviewId: string };
    expect((await reconcile(user, empty, { reviewId: latest.reviewId })).status).toBe(200);
    expect(await ids(user)).toEqual([]);
    const again = await (await reconcile(user, one)).json();
    expect(again).toMatchObject({ counts: { added: 1 } });
  });
});
