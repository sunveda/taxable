import { readFileSync } from 'node:fs';
import { captureBitcoinAddress } from '@svdt/importers/bitcoin';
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

const cryptoComHeader =
  'Timestamp (UTC),Transaction Description,Currency,Amount,To Currency,To Amount,Native Currency,Native Amount,Native Amount (in USD),Transaction Kind';

const importCsv = (userId: string, csv = CSV, account = 'coinbase', key = keyA) =>
  call('POST', `/v1/users/${userId}/imports?account=${account}&filename=history.csv`, {
    key,
    body: csv,
  });

interface Calc {
  transferMatches: { withdrawalId: string; depositId: string; transferId: string }[];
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

  it('imports overlapping Crypto.com Token Wallet CSVs and calculates from the executed fiat legs', async () => {
    const userId = await newUser();

    const buy = '2025-01-01 12:00:00,Buy,USD,-70,BTC,0.002,USD,73,73,viban_purchase';
    const sell = '2025-02-01 12:00:00,Sell,BTC,-0.002,USD,90,USD,92,92,crypto_viban_exchange';
    const unknown = '2025-03-01 12:00:00,Review,CRO,1,,,USD,1,1,unmapped_credit';
    const first = await importCsv(
      userId,
      [cryptoComHeader, buy, sell, unknown].join('\n'),
      'token-wallet',
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      importer: { id: 'cryptocom.token-wallet.csv.v1', status: 'unverified' },
      stats: { rows: 3, imported: 2, skipped: 0 },
      warnings: [{ line: 4, code: 'unsupported_type' }],
    });
    const revisedDisplay =
      '2025-02-01 12:00:00,売却,BTC,-0.0020,USD,90.00,JPY,13800,91,crypto_viban_exchange,hash';
    const overlap = [cryptoComHeader + ',Transaction Hash', revisedDisplay].join('\n');
    const second = await importCsv(userId, overlap, 'token-wallet');
    expect(second.status).toBe(201);
    expect(await second.json()).toMatchObject({ upserted: 1, conflicts: [] });
    const ledger = await (await call('GET', `/v1/users/${userId}/events`)).json();
    expect(ledger).toMatchObject({
      data: [
        { event: { kind: 'trade', sent: { quantity: '70' } } },
        { event: { kind: 'trade', received: { quantity: '90' } } },
      ],
    });
    const calculation = await calculate(userId);
    expect(calculation.disposals).toMatchObject([{ gain: '20' }]);
  });

  it('carries a shared dust conversion credit into the subsequent CRO sale on repeat imports', async () => {
    const userId = await newUser();
    const dust = [
      '2025-02-01 12:00:00,Convert Dust,CRO,3,,,USD,9,9,dust_conversion_credited',
      '2025-02-01 12:00:00,Convert Dust,UNI,-1,,,USD,-6,-6,dust_conversion_debited',
      '2025-02-01 12:00:00,Convert Dust,DOT,-1,,,USD,-3,-3,dust_conversion_debited',
    ];
    const full = [
      cryptoComHeader,
      '2025-01-01 12:00:00,Buy,USD,-4,UNI,1,USD,4,4,viban_purchase',
      '2025-01-01 12:00:00,Buy,USD,-2,DOT,1,USD,2,2,viban_purchase',
      ...dust,
      '2025-03-01 12:00:00,Sell,CRO,-3,USD,15,USD,15,15,crypto_viban_exchange',
    ];
    const uploaded = await importCsv(userId, full.join('\n'), 'wallet');
    expect(uploaded.status).toBe(201);
    expect(await uploaded.json()).toMatchObject({
      stats: { rows: 6, imported: 6, skipped: 0 },
      upserted: 5,
      warnings: [{ line: 4, code: 'assumption' }],
    });
    const overlap = await importCsv(
      userId,
      [cryptoComHeader, ...dust.reverse()].join('\n'),
      'wallet',
    );
    expect(await overlap.json()).toMatchObject({
      stats: { rows: 3, imported: 3 },
      upserted: 2,
      conflicts: [],
    });
    const calculation = await calculate(userId);
    expect(calculation.disposals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ asset: 'UNI', proceeds: '6', gain: '2' }),
        expect.objectContaining({ asset: 'DOT', proceeds: '3', gain: '1' }),
      ]),
    );
    expect(calculation.summary.shortTerm.gain).toBe('9');
    expect(calculation.issues).toEqual([]);
  });

  it('imports overlapping bitbank brokerage downloads and calculates a yen disposal in Japan time', async () => {
    const userId = await newUser();
    const header = '注文ID,通貨,売/買,数量,指値価格,売買日時';
    const buy = '90071992547409930,btc,買,0.002,8000000,2025/01/01 00:05:00';
    const sell = '90071992547409931,btc,売,0.001,10000000,2025/12/31 23:55:00';
    const send = async (rows: string[]) => {
      const response = await importCsv(userId, [header, ...rows].join('\r\n'), 'bitbank');
      expect(response.status).toBe(201);
      return response.json();
    };
    expect(await send([buy, sell])).toMatchObject({
      importer: { id: 'bitbank.brokerage.csv.v1', status: 'unverified' },
      upserted: 2,
      warnings: [
        {
          line: 2,
          code: 'assumption',
          message: expect.stringContaining('settled yen'),
          messageJa: expect.stringContaining('受渡金額'),
        },
        { line: 3, code: 'assumption' },
      ],
    });
    expect(await send([sell])).toMatchObject({ upserted: 1, conflicts: [] });
    const ledger = await (await call('GET', `/v1/users/${userId}/events`)).json();
    expect(ledger).toMatchObject({
      data: [
        { event: { received: { asset: 'BTC', quantity: '0.002' }, sourceRef: 'line 2' } },
        { event: { sent: { asset: 'BTC', quantity: '0.001' }, sourceRef: 'line 2' } },
      ],
    });
    const response = await call('POST', `/v1/users/${userId}/calculations`, {
      json: { jurisdiction: 'jp', taxYear: 2025 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      disposals: [{ asset: 'BTC', proceeds: '10000', gain: '2000' }],
      summary: { model: 'jp_miscellaneous_income', miscellaneousIncome: '2000' },
      issues: [],
    });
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

    expect(page.data[0]).toMatchObject({ filename: 'history.csv', event: { sourceRef: 'line 2' } });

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

  it('preserves a classified spend when a later deposit looks like the same transfer', async () => {
    const user = await newUser();
    await importCsv(user);
    const path = `/v1/users/${user}/overrides`;
    const eventId = 'canonical:coinbase:t3';
    const spent = await call('POST', path, {
      json: { eventId, action: { type: 'classify_withdrawal', as: 'spent', proceeds: '1000' } },
    });
    expect(spent.status).toBe(201);
    const { id: spentId } = (await spent.json()) as { id: string };
    expect((await calculate(user)).summary.shortTerm.gain).toBe('895');
    await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,id\n2025-07-01T11:00:00Z,deposit,BTC,0.01,d1\n',
      'wallet',
    );
    const after = await calculate(user);
    expect(after.transferMatches).toEqual([]);
    expect(after.summary.shortTerm.gain).toBe('895');
    expect(after.overrides).toMatchObject([{ status: 'applied' }]);
    expect(after.issues.map((i) => i.kind)).toContain('missing_basis');
    await call('POST', path, {
      json: { eventId, action: { type: 'revoke', overrideId: spentId } },
    });
    const restored = await calculate(user);
    expect(restored.transferMatches).toHaveLength(1);
    expect(restored.summary.shortTerm.gain).toBe('397.5');
    expect(restored.overrides).toMatchObject([{ status: 'revoked' }, { status: 'applied' }]);
    expect(restored.issues.map((i) => i.kind)).not.toContain('orphaned_override');
  });

  it('retains the imported deposit and its audit history when corrected and replayed', async () => {
    const user = await newUser();
    const csv =
      'timestamp,type,received_asset,received_quantity,value,value_currency,id\n2025-09-01T10:00:00Z,deposit,BTC,0.02,1100,USD,receipt';
    const eventId = 'canonical:wallet:receipt';
    const path = '/v1/users/' + user + '/overrides';
    expect((await importCsv(user, csv, 'wallet')).status).toBe(201);
    const post = (action: unknown) => call('POST', path, { json: { eventId, action } });
    expect((await post({ type: 'classify_deposit_income', incomeType: 'unknown' })).status).toBe(
      400,
    );
    const saved = await post({ type: 'classify_deposit_income', incomeType: 'staking' });
    expect(saved.status).toBe(201);
    const { id } = (await saved.json()) as { id: string };
    expect((await importCsv(user, csv, 'wallet')).status).toBe(201);
    expect(await calculate(user)).toMatchObject({
      income: [{ eventId, incomeType: 'staking', value: '1100' }],
      overrides: [{ status: 'applied', appliedIncomeType: 'staking' }],
    });
    const raw = await call('GET', '/v1/users/' + user + '/events');
    expect(await raw.json()).toMatchObject({
      data: [{ id: eventId, event: { kind: 'external_deposit' } }],
    });
    expect((await post({ type: 'revoke', overrideId: id })).status).toBe(201);
    expect(await calculate(user)).toMatchObject({
      income: [],
      overrides: [{ status: 'revoked' }, { status: 'applied' }],
    });
  });

  it('updates the existing holding when a previously ignored contract column becomes effective', async () => {
    const user = await newUser();
    // Seed the ledger as canonical v1 stored it. The ID comes from running the legacy
    // parser on the exact CSV re-imported below, including its then-unknown extension.
    const row = '2025-01-01T12:00:00Z,income,ABC,1';
    const previous = 'timestamp,type,received_asset,received_quantity,id\n' + row + ',1070kjhzotl';
    expect((await importCsv(user, previous, 'wallet')).status).toBe(201);
    expect(await calculate(user)).toMatchObject({ holdings: [{ asset: 'ABC', quantity: '1' }] });
    const token = 'eip155:1/erc20:0x' + 'aB'.repeat(20);
    const original =
      'timestamp,type,received_asset,received_asset_id,received_quantity\n' +
      `2025-01-01T12:00:00Z,income,ABC,${token},1`;
    expect((await importCsv(user, original, 'wallet')).status).toBe(201);
    const raw = await call('GET', `/v1/users/${user}/events`);
    expect(await raw.json()).toMatchObject({
      data: [
        { id: 'canonical:wallet:1070kjhzotl', event: { received: { asset: token.toLowerCase() } } },
      ],
    });
    expect(await calculate(user)).toMatchObject({
      holdings: [{ asset: token.toLowerCase(), quantity: '1' }],
    });
  });

  it('separates same-symbol contracts across imports, holdings and spam review', async () => {
    const user = await newUser();
    const first = 'eip155:1/erc20:0x' + 'aB'.repeat(20);
    const second = first.replace(':1/', ':8453/');
    const csv = [
      'timestamp,type,received_asset,received_asset_id,received_quantity,value,value_currency,id',
      `2025-09-01T10:00:00Z,income,USD,${first},3,120,USD,a`,
      `2025-09-01T10:00:00Z,income,USD,${second},4,80,USD,b`,
    ].join('\n');
    for (const upload of [csv, csv.replaceAll('aB', 'ab')]) {
      const response = await importCsv(user, upload, 'wallet');
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ stats: { imported: 2 }, conflicts: [] });
    }
    const baseline = await calculate(user);
    expect(baseline).toMatchObject({
      holdings: expect.arrayContaining([
        expect.objectContaining({ asset: first.toLowerCase(), quantity: '3', costBasis: '120' }),
        expect.objectContaining({ asset: second.toLowerCase(), quantity: '4', costBasis: '80' }),
      ]),
    });
    const mark = await call('POST', `/v1/users/${user}/overrides`, {
      json: {
        eventId: 'canonical:wallet:a',
        action: { type: 'exclude_spam_receipt', asset: first.toLowerCase() },
      },
    });
    expect(mark.status).toBe(201);
    expect(await calculate(user)).toMatchObject({
      income: [{ asset: second.toLowerCase(), value: '80' }],
      holdings: [{ asset: second.toLowerCase(), quantity: '4' }],
    });
  });

  it('persists isolated contract rules across imports and honours a reversible receipt exception', async () => {
    const user = await newUser();
    const other = await newUser();
    const path = `/v1/users/${user}/receipt-token-rules`;
    const token = 'eip155:1/erc20:0x' + 'aB'.repeat(20);
    const mint =
      'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const change = (asset: string, rule: string | null, key = keyA) =>
      call('PATCH', path, { key, json: { asset, rule } });
    expect((await change('BTC', 'deny')).status).toBe(400);
    expect((await change(token, 'spam')).status).toBe(400);
    expect((await change(token, 'deny', keyB)).status).toBe(404);
    expect((await call('GET', path, { key: null })).status).toBe(401);
    const responses = await Promise.all([change(token, 'deny'), change(mint, 'allow')]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await (await call('GET', path)).json()).toEqual({
      [token.toLowerCase()]: 'deny',
      [mint]: 'allow',
    });
    expect(await (await call('GET', `/v1/users/${other}/receipt-token-rules`)).json()).toEqual({});
    const csv = [
      'timestamp,type,received_asset,received_asset_id,received_quantity,value,value_currency,id',
      `2025-09-01T10:00:00Z,income,ABC,${token},1,10,USD,a`,
      `2025-09-01T10:00:00Z,income,ABC,${mint},2,20,USD,b`,
    ].join('\n');
    for (const account of ['one', 'two'])
      expect((await importCsv(user, csv, account)).status).toBe(201);
    const eventId = 'canonical:one:a';
    const second = 'canonical:two:a';
    const initial = await calculate(user);
    expect(initial).toMatchObject({
      holdings: [
        { accountId: 'one', asset: mint },
        { accountId: 'two', asset: mint },
      ],
      tokenExcludedEventIds: [eventId, second],
    });
    expect(
      await (await call('GET', `/v1/users/${user}/events?eventId=${eventId}`)).json(),
    ).toMatchObject({ data: [{ id: eventId }] });
    const override = (action: unknown) =>
      call('POST', `/v1/users/${user}/overrides`, { json: { eventId, action } });
    const included = await override({ type: 'include_token_receipt', asset: token.toLowerCase() });
    expect(included.status).toBe(201);
    expect((await importCsv(user, csv, 'one')).status).toBe(201);
    expect(await calculate(user)).toMatchObject({
      tokenExcludedEventIds: [second],
      income: expect.arrayContaining([expect.objectContaining({ eventId, value: '10' })]),
    });
    const { id } = (await included.json()) as { id: string };
    expect((await override({ type: 'revoke', overrideId: id })).status).toBe(201);
    expect(await calculate(user)).toMatchObject({ tokenExcludedEventIds: [eventId, second] });
    expect((await change(token, 'allow')).status).toBe(200);
    expect(await calculate(user)).toMatchObject({ tokenExcludedEventIds: [] });
    expect(await (await change(token, null)).json()).toEqual({ [mint]: 'allow' });
    expect((await change(token, null)).status).toBe(200);
    const history = (await (await call('GET', path + '/history')).json()) as {
      data: { asset: string; rule: string | null; author: string; createdAt: string }[];
    };
    expect(
      history.data.filter((row) => row.asset === token.toLowerCase()).map((row) => row.rule),
    ).toEqual([null, 'allow', 'deny']);
    expect(
      history.data.every(
        (row) => row.author === 'key:test-a' && Number.isFinite(Date.parse(row.createdAt)),
      ),
    ).toBe(true);
    expect((await call('GET', path + '/history', { key: keyB })).status).toBe(404);
    expect((await call('DELETE', `/v1/users/${user}`)).ok).toBe(true);
    expect((await call('GET', path + '/history')).status).toBe(404);
  });

  it('reports the source of skipped writes and preserves the first saved event', async () => {
    const user = await newUser();
    const header =
      'timestamp,type,received_asset,received_quantity,value,value_currency,id,income_type,ledger_format';
    const row = (id: string, value: number) =>
      `2025-09-01T10:00:00Z,income,XYZ,1,${value},USD,${id},airdrop,svdt-ledger-v1`;
    const original = row('canonical:first:owned', 20);
    expect((await importCsv(user, [header, original].join('\n'), 'first')).status).toBe(201);
    const upload = [
      header,
      row('canonical:first:owned', 90),
      row('canonical:second:new', 30),
      row('canonical:second:new', 60),
    ].join('\n');
    const save = await importCsv(user, upload, 'second');
    expect(save.status).toBe(201);
    expect(await save.json()).toMatchObject({
      stats: { rows: 3, imported: 3, skipped: 0 },
      upserted: 1,
      conflicts: ['canonical:second:new', 'canonical:first:owned'],
      conflictDetails: [
        { eventId: 'canonical:second:new', reason: 'duplicate_in_file', sourceRef: 'line 4' },
        { eventId: 'canonical:first:owned', reason: 'other_account', sourceRef: 'line 2' },
      ],
    });
    expect(await calculate(user)).toMatchObject({
      income: expect.arrayContaining([
        expect.objectContaining({ eventId: 'canonical:first:owned', value: '20' }),
        expect.objectContaining({ eventId: 'canonical:second:new', value: '30' }),
      ]),
    });
    const replay = await importCsv(
      user,
      [header, row('canonical:second:new', 35)].join('\n'),
      'second',
    );
    expect(await replay.json()).toMatchObject({ upserted: 1, conflicts: [], conflictDetails: [] });
    const ledger = await call('GET', '/v1/users/' + user + '/events');
    expect(((await ledger.json()) as { data: unknown[] }).data).toHaveLength(2);
  });

  it('keeps a spam receipt visible and reversible through re-import and the calculation API', async () => {
    const user = await newUser();
    const csv =
      'timestamp,type,received_asset,received_quantity,value,value_currency,id,income_type\n2025-09-01T10:00:00Z,income,XYZ,3,120,USD,token,airdrop';
    const eventId = 'canonical:wallet:token';
    const post = (action: unknown) =>
      call('POST', '/v1/users/' + user + '/overrides', { json: { eventId, action } });
    expect((await importCsv(user, csv, 'wallet')).status).toBe(201);
    const before = await calculate(user);
    expect(before).toMatchObject({ income: [{ eventId, value: '120' }] });
    expect((await post({ type: 'exclude_spam_receipt' })).status).toBe(400);
    const saved = await post({ type: 'exclude_spam_receipt', asset: 'XYZ' });
    expect(saved.status).toBe(201);
    const { id } = (await saved.json()) as { id: string };
    expect((await importCsv(user, csv, 'wallet')).status).toBe(201);
    const archive =
      'timestamp,type,received_asset,received_quantity,value,value_currency,id,income_type,ledger_format\n' +
      '2025-09-01T10:00:00Z,income,XYZ,3,120,USD,' +
      eventId +
      ',airdrop,svdt-ledger-v1';
    const wrongAccount = await importCsv(user, archive, 'second-wallet');
    expect(await wrongAccount.json()).toMatchObject({ upserted: 0, conflicts: [eventId] });
    const restored = await importCsv(user, archive, 'wallet');
    expect(await restored.json()).toMatchObject({ upserted: 1, conflicts: [] });
    expect(await calculate(user)).toMatchObject({
      income: [],
      holdings: [],
      issues: [],
      overrides: [{ status: 'applied', excludedAsSpam: true }],
    });
    const raw = await call(
      'GET',
      '/v1/users/' + user + '/events?eventId=' + encodeURIComponent(eventId),
    );
    expect(await raw.json()).toMatchObject({
      data: [
        { id: eventId, event: { kind: 'income', incomeType: 'airdrop', sourceRef: 'line 2' } },
      ],
    });
    expect((await post({ type: 'revoke', overrideId: id })).status).toBe(201);
    expect(await calculate(user)).toMatchObject({
      income: [{ eventId, value: '120' }],
      overrides: [{ status: 'revoked' }, { status: 'applied' }],
    });
  });

  it('finds a source row beyond the first page by exact ID within its user and tenant', async () => {
    const userId = await newUser();
    const otherUser = await newUser();
    const eventId = 'canonical:coinbase:t3+&/end';
    await importCsv(userId, CSV.replace(',,,t3', ',,,t3+&/end'));
    const query = new URLSearchParams({ limit: '1', eventId });
    const path = (id: string) => `/v1/users/${id}/events?${query}`;
    const response = await call('GET', path(userId));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        expect.objectContaining({
          id: eventId,
          filename: 'history.csv',
          event: expect.objectContaining({ sourceRef: 'line 4' }),
        }),
      ],
      nextCursor: null,
    });
    expect(await (await call('GET', path(otherUser))).json()).toEqual({
      data: [],
      nextCursor: null,
    });
    expect((await call('GET', path(userId), { key: keyB })).status).toBe(404);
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

describe('saved import outcomes', () => {
  it('retains each upload’s counts and pages its original conflicts after replay', async () => {
    const user = await newUser();
    const other = await newUser();
    const rows = CSV.trim().split('\n');
    const csv = [...rows, ...Array<string>(52).fill(rows[1]!)].join('\n');
    const uploaded = await importCsv(user, csv);
    expect(uploaded.status).toBe(201);
    const { importId, conflictDetails } = (await uploaded.json()) as {
      importId: string;
      conflictDetails: unknown[];
    };
    expect(conflictDetails).toHaveLength(52);
    const replay = await importCsv(user);
    const { importId: second } = (await replay.json()) as { importId: string };
    const path = (owner: string, id: string) => `/v1/users/${owner}/imports/${id}/conflicts`;
    const get = async (url: string) => {
      const res = await call('GET', url);
      expect(res.status).toBe(200);
      return res.json();
    };
    expect(await get(path(user, importId))).toEqual({
      accountName: 'coinbase',
      filename: 'history.csv',
      total: 52,
      data: conflictDetails.slice(0, 50),
    });
    expect(await get(path(user, importId) + '?offset=50')).toMatchObject({
      total: 52,
      data: conflictDetails.slice(50),
    });
    expect(await get(path(user, importId) + '?offset=60')).toMatchObject({ total: 52, data: [] });
    expect(await get(path(user, second))).toMatchObject({ total: 0, data: [] });
    const history = (await get(`/v1/users/${user}/imports`)) as { data: unknown[] };
    expect(history.data).toMatchObject([
      { id: second, upserted: 3, conflictCount: 0 },
      { id: importId, upserted: 3, conflictCount: 52 },
    ]);
    expect(history.data[1]).not.toHaveProperty('conflictDetails');
    expect((await call('GET', path(other, importId))).status).toBe(404);
    expect((await call('GET', path(user, importId), { key: keyB })).status).toBe(404);
    expect((await call('GET', path(user, importId) + '?limit=101')).status).toBe(400);
    expect((await call('GET', path(user, importId), { key: null })).status).toBe(401);
  });
});

describe('saved import warnings', () => {
  it('returns original rows in bounded pages and scopes details to the owner', async () => {
    const userId = await newUser();
    const other = await newUser();
    const csv =
      CSV.trimEnd() +
      '\n' +
      Array.from({ length: 53 }, (_, i) => `bad-${i},trade,USD,1,BTC,1,,,bad${i}`).join('\n');
    const uploaded = await importCsv(userId, csv);
    expect(uploaded.status).toBe(201);
    const { importId, warnings } = (await uploaded.json()) as {
      importId: string;
      warnings: unknown[];
    };
    expect(warnings).toHaveLength(53);
    const path = (id: string) => `/v1/users/${id}/imports/${importId}/warnings`;
    const first = await call('GET', path(userId));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      accountName: 'coinbase',
      filename: 'history.csv',
      total: 53,
      data: warnings.slice(0, 50),
    });
    expect(await (await call('GET', path(userId) + '?offset=50&limit=2')).json()).toMatchObject({
      total: 53,
      data: warnings.slice(50, 52),
    });
    expect(await (await call('GET', path(userId) + '?offset=100')).json()).toMatchObject({
      total: 53,
      data: [],
    });
    expect((await call('GET', path(userId) + '?limit=101')).status).toBe(400);
    expect((await call('GET', path(other))).status).toBe(404);
    expect((await call('GET', path(userId), { key: keyB })).status).toBe(404);
    const summary = (await (await call('GET', `/v1/users/${userId}/imports`)).json()) as {
      data: Record<string, unknown>[];
    };
    expect(summary.data[0]).toMatchObject({ id: importId, warningCount: 53 });
    expect(summary.data[0]).not.toHaveProperty('warnings');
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

describe('Bitcoin snapshot ledger consistency', () => {
  it('keeps one account and refuses a stale or truncated replay atomically', async () => {
    const user = await newUser();
    const source = readFileSync(new URL('./fixtures/bitcoin-mainnet.csv', import.meta.url), 'utf8');
    const address = '1FhNPRh1TxVidoKkWFEpdmK5RXw9vG1KUb';
    const earlier = await captureBitcoinAddress(address, async (path) =>
      path === 'blocks/tip/hash'
        ? 'a'.repeat(64)
        : JSON.stringify({
            address,
            chain_stats: {
              tx_count: 0,
              funded_txo_count: 0,
              funded_txo_sum: 0,
              spent_txo_count: 0,
              spent_txo_sum: 0,
            },
          }),
    );
    expect((await importCsv(user, earlier, 'cold')).status).toBe(201);
    expect((await importCsv(user, source, 'cold')).status).toBe(201);
    expect((await importCsv(user, source, 'cold')).status).toBe(201);
    for (const [data, account] of [
      [earlier, 'cold'],
      [source, 'other'],
    ] as const) {
      const response = await importCsv(user, data, account);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'bitcoin_conflict' } });
    }
    expect((await importCsv(user, source.slice(0, source.lastIndexOf('\n')), 'cold')).status).toBe(
      422,
    );
    const receipts = (await (await call('GET', '/v1/users/' + user + '/imports')).json()) as {
      data: unknown[];
    };
    expect(receipts.data).toHaveLength(3);
    const ledger = (await (await call('GET', '/v1/users/' + user + '/events')).json()) as {
      data: unknown[];
    };
    expect(ledger.data).toHaveLength(3);
    expect(ledger.data).toMatchObject([
      { event: { kind: 'external_deposit', received: { asset: 'BTC', quantity: '55.86' } } },
      { event: { kind: 'external_withdrawal', sent: { asset: 'BTC', quantity: '40.42' } } },
      { event: { kind: 'external_withdrawal', sent: { asset: 'BTC', quantity: '15.44' } } },
    ]);
  });
});

describe('mining receipt review', () => {
  it('identifies each paid output, retains it for review, and reverses only the chosen reward correction', async () => {
    const user = await newUser();
    const address = '1FhNPRh1TxVidoKkWFEpdmK5RXw9vG1KUb';
    const hash = 'e'.repeat(64);
    const summary = {
      address,
      chain_stats: {
        tx_count: 1,
        funded_txo_count: 3,
        funded_txo_sum: 150000000,
        spent_txo_count: 0,
        spent_txo_sum: 0,
      },
    };
    const tx = {
      txid: hash,
      fee: 0,
      vin: [{ is_coinbase: true, prevout: null }],
      vout: [100000000, 0, 50000000].map((value) => ({ value, scriptpubkey_address: address })),
      status: {
        confirmed: true,
        block_hash: 'b'.repeat(64),
        block_height: 895000,
        block_time: Date.parse('2025-05-03T10:00:00Z') / 1000,
      },
    };
    const snapshot = await captureBitcoinAddress(address, async (path) =>
      path === 'blocks/tip/hash'
        ? 'a'.repeat(64)
        : JSON.stringify(path.endsWith('/chain') ? [tx] : summary),
    );
    const withdrawals =
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id\n2025-05-01T10:00:00Z,trade,USD,25000,BTC,1,buy\n2025-05-03T09:00:00Z,withdrawal,BTC,1,,,same-amount';
    expect((await importCsv(user, withdrawals, 'exchange')).status).toBe(201);
    const response = await importCsv(user, snapshot, 'miner');
    expect(response.status).toBe(201);
    const { importId, warnings } = (await response.json()) as {
      importId: string;
      warnings: { eventId: string; message: string; messageJa: string }[];
    };
    const ids = [0, 2].map((index) => 'bitcoin:' + address + ':in:' + hash + ':' + index);
    expect(warnings.map((w) => w.eventId)).toEqual(ids);
    const saved = await call(
      'GET',
      '/v1/users/' + user + '/imports/' + importId + '/warnings?offset=1&limit=1',
    );
    expect(await saved.json()).toMatchObject({
      total: 2,
      data: [{ eventId: ids[1], messageJa: expect.stringContaining('0.5 BTC') }],
    });
    const eventId = warnings[1]!.eventId;
    const target = await call(
      'GET',
      '/v1/users/' + user + '/events?' + new URLSearchParams({ eventId }),
    );
    expect(await target.json()).toMatchObject({
      data: [
        {
          id: eventId,
          event: { kind: 'external_deposit', bitcoinCoinbase: true, received: { quantity: '0.5' } },
        },
      ],
    });
    const before = await calculate(user);
    expect(before.transferMatches).toEqual([]);
    expect(
      before.issues
        .filter((i) => i.kind === 'missing_basis')
        .flatMap((i) => i.eventIds)
        .sort(),
    ).toEqual(ids);
    const post = (action: unknown) =>
      call('POST', '/v1/users/' + user + '/overrides', { json: { eventId, action } });
    expect((await post({ type: 'set_unit_price', asset: 'BTC', unitPrice: '20000' })).status).toBe(
      201,
    );
    const decision = await post({ type: 'classify_deposit_income', incomeType: 'mining' });
    expect(decision.status).toBe(201);
    const { id } = (await decision.json()) as { id: string };
    expect((await importCsv(user, snapshot, 'miner')).status).toBe(201);
    const after = await calculate(user);
    expect(after).toMatchObject({ income: [{ eventId, incomeType: 'mining', value: '10000' }] });
    expect(
      after.issues.filter((i) => i.kind === 'missing_basis').flatMap((i) => i.eventIds),
    ).toEqual([ids[0]]);
    expect((await post({ type: 'revoke', overrideId: id })).status).toBe(201);
    const undone = await calculate(user);
    expect(undone).toMatchObject({ income: [], transferMatches: [] });
    expect(
      undone.issues
        .filter((i) => i.kind === 'missing_basis')
        .flatMap((i) => i.eventIds)
        .sort(),
    ).toEqual(ids);
  });
});
