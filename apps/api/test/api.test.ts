import { createApiKey, createDatabase, createTenant, migrate, type Database } from '@svdt/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  it('rejects a truncated quoted record without saving the preceding transactions', async () => {
    const userId = await newUser();
    const result = await importCsv(userId, CSV + '"unfinished\nfollowing,row');
    expect(result.status).toBe(422);
    expect(await result.json()).toMatchObject({ error: { code: 'unclosed_csv_quote', line: 5 } });
    for (const collection of ['imports', 'events']) {
      const list = await call('GET', `/v1/users/${userId}/${collection}`);
      expect(list.status).toBe(200);
      expect(await list.json()).toMatchObject({ data: [] });
    }
    expect((await importCsv(userId, CSV)).status).toBe(201);
  });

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

it('saves and reuses a scoped column mapping while hashing the original CSV bytes', async () => {
  const user = await newUser();
  const path = '/v1/users/' + user + '/imports';
  const mapping = {
    timestamp: '日付',
    type: 'Action',
    received_quantity: 'Units',
    received_asset: 'Asset',
    id: 'ID',
  };
  const csv = '日付,Action,Units,Asset,ID\r\n2025-02-01T00:00:00Z,deposit,2,BTC,order1\r\n';
  const upload = (body: string, encoded: string) =>
    app.request(path + '?account=desk&importerId=svdt.mapped.v1', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + keyA,
        'content-type': 'text/csv',
        'x-svdt-column-mapping': encoded,
      },
      body,
    });
  const first = await upload(csv, encodeURIComponent(JSON.stringify(mapping)));
  expect(first.status).toBe(201);
  const { createHash } = await import('node:crypto');
  expect(await first.json()).toMatchObject({
    sha256: createHash('sha256').update(csv).digest('hex'),
    stats: { imported: 1 },
  });
  const history = (await (await call('GET', path)).json()) as {
    data: { columnMapping: Record<string, string> }[];
  };
  expect(history.data[0]!.columnMapping).toEqual(mapping);
  expect(
    (await upload(csv, encodeURIComponent(JSON.stringify(history.data[0]!.columnMapping)))).status,
  ).toBe(201);
  expect(await (await call('GET', '/v1/users/' + user + '/events')).json()).toMatchObject({
    data: [{ id: 'canonical:desk:order1' }],
  });
  expect(
    (await upload(csv.replace('Units', 'Shares'), encodeURIComponent(JSON.stringify(mapping))))
      .status,
  ).toBe(422);
  expect((await upload(csv, '%broken')).status).toBe(422);
  expect(await (await call('GET', path)).json()).toMatchObject({
    data: [{ columnMapping: mapping }, { columnMapping: mapping }],
  });
  expect((await call('GET', path, { key: keyB })).status).toBe(404);
});

it.each([
  [',', 1, undefined],
  [';', 1, undefined],
  ['\t', 1, undefined],
  [',', 3, undefined],
  [';', 3, undefined],
  ['\t', 3, undefined],
  [';', 3, 'dmy'],
] as const)(
  'round trips a label mapping using %j and header record %i and date order %s, preserves raw bytes and reuses reordered headers',
  async (delimiter, headerRecord, dateOrder) => {
    const user = await newUser();
    const path = '/v1/users/' + user;
    const mapping = {
      ...(dateOrder
        ? { version: 6, defaultOffset: '+09:00', delimiter, headerRecord, dateOrder }
        : headerRecord > 1
          ? { version: 5, defaultOffset: '+09:00', delimiter, headerRecord }
          : delimiter === ','
            ? { version: 2 }
            : { version: 4, defaultOffset: '+09:00', delimiter }),
      columns: {
        timestamp: '日時',
        type: '操作',
        received_asset: '資産',
        received_quantity: '数量',
      },
      transactionTypes: [{ source: '入金', type: 'deposit' }],
    };
    const upload = (csv: string, definition: unknown) =>
      app.request(path + '/imports?account=desk&importerId=svdt.mapped.v1', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + keyA,
          'content-type': delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv',
          'x-svdt-column-mapping': encodeURIComponent(JSON.stringify(definition)),
        },
        body: csv,
      });
    const inputDate = dateOrder ? '23/04/2025T00:00:00Z' : '2025-01-01T00:00:00Z';
    const csv = '日時,操作,資産,数量\r\n' + inputDate + ',入金,ETH,2\r\n';
    const preamble = headerRecord === 1 ? '' : 'Report title\r\n\r\n"Account\r\nsummary"\r\n';
    const content = preamble + csv.replaceAll(',', delimiter);
    if (headerRecord > 1)
      expect((await upload(content, { ...mapping, headerRecord: 2 })).status).toBe(422);
    const first = await upload(content, mapping);
    expect(first.status).toBe(201);
    const { createHash } = await import('node:crypto');
    expect(await first.json()).toMatchObject({
      sha256: createHash('sha256').update(content).digest('hex'),
      stats: { imported: 1 },
    });
    const { data } = (await (await call('GET', path + '/imports')).json()) as {
      data: { columnMapping: unknown }[];
    };
    expect(data[0]?.columnMapping).toEqual(mapping);
    expect(
      (
        await upload(
          preamble + ('数量,資産,操作,日時\n2,ETH,入金,' + inputDate).replaceAll(',', delimiter),
          data[0]?.columnMapping,
        )
      ).status,
    ).toBe(201);
    expect(await (await call('GET', path + '/events')).json()).toMatchObject({
      data: [{ event: { kind: 'external_deposit', received: { asset: 'ETH', quantity: '2' } } }],
    });
    expect(
      (
        await upload(content, {
          ...mapping,
          transactionTypes: [{ source: 'deposit', type: 'ignore' }],
        })
      ).status,
    ).toBe(422);
    for (const source of ['nul\u0000label', 'invalid\uD800']) {
      expect(
        (await upload(content, { ...mapping, transactionTypes: [{ source, type: 'deposit' }] }))
          .status,
      ).toBe(422);
    }
    expect((await call('GET', path + '/imports', { key: keyB })).status).toBe(404);
  },
);

it('reuses the source time offset from import history without duplicating the event', async () => {
  const path = '/v1/users/' + (await newUser());
  const csv = 'Time,Action,Coin,Qty,Acquired\r\n2025-01-01 00:05,deposit,BTC,3,2024-12-31 23:00';
  const mapping = {
    version: 3,
    columns: {
      timestamp: 'Time',
      type: 'Action',
      received_asset: 'Coin',
      received_quantity: 'Qty',
      acquired_at: 'Acquired',
    },
    transactionTypes: [],
    defaultOffset: '+09:00',
  };
  const upload = (definition: unknown) =>
    app.request(path + '/imports?account=desk&importerId=svdt.mapped.v1', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + keyA,
        'content-type': 'text/csv',
        'x-svdt-column-mapping': encodeURIComponent(JSON.stringify(definition)),
      },
      body: csv,
    });
  expect((await upload({ ...mapping, defaultOffset: '+24:00' })).status).toBe(422);
  expect((await upload(mapping)).status).toBe(201);
  const { data } = (await (await call('GET', path + '/imports')).json()) as {
    data: { columnMapping: unknown }[];
  };
  expect(data).toHaveLength(1);
  expect(data[0]?.columnMapping).toEqual(mapping);
  expect((await upload(data[0]?.columnMapping)).status).toBe(201);
  const events = (await (await call('GET', path + '/events')).json()) as { data: unknown[] };
  expect(events.data).toHaveLength(1);
  expect(events.data[0]).toMatchObject({
    event: { timestamp: '2025-01-01T00:05:00+09:00', acquiredAt: '2024-12-31T23:00:00+09:00' },
  });
  expect((await upload({ ...mapping, defaultOffset: '-03:30' })).status).toBe(201);
  const corrected = (await (await call('GET', path + '/events')).json()) as { data: unknown[] };
  expect(corrected.data).toHaveLength(1);
  expect(corrected.data[0]).toMatchObject({
    occurredAt: '2025-01-01T03:35:00.000Z',
    event: { timestamp: '2025-01-01T00:05:00-03:30', acquiredAt: '2024-12-31T23:00:00-03:30' },
  });
});

it('upserts a mapped row without a transaction ID across whitespace-only re-exports', async () => {
  const user = await newUser();
  const path = '/v1/users/' + user;
  const headers = {
    authorization: 'Bearer ' + keyA,
    'content-type': 'text/csv',
    'x-svdt-column-mapping': encodeURIComponent(
      JSON.stringify({
        timestamp: 'Time',
        type: 'Type',
        received_quantity: 'Amount',
        received_asset: 'Asset',
      }),
    ),
  };
  for (const row of ['BTC,1,desk', ' BTC , 1 ,desk  ']) {
    const response = await app.request(path + '/imports?account=desk', {
      method: 'POST',
      headers,
      body: 'Time,Type,Asset,Amount,Note\n2025-01-01T00:00:00Z,deposit,' + row,
    });
    expect(response.status).toBe(201);
  }
  const page = (await (await call('GET', path + '/events')).json()) as { data: unknown[] };
  expect(page.data).toHaveLength(1);
});
