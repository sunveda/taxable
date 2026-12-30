import { expect, it, vi } from 'vitest';
import { demoBackend } from './demo-backend';

it('only writes a generated withdrawal fee with its original row in the demo', async () => {
  const user = 'avoid-mixed-withdrawal';
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const out = '2025-02-01T00:00:00Z,withdrawal,move,ETH,1,';
  const upload = (csv: string, account = 'wallet') =>
    demoBackend.importCsv(user, {
      account,
      filename: 'pair.csv',
      content: new TextEncoder().encode(csv),
    });
  const first = await upload([header, out + ',', out + 'BTC,0.2'].join('\n'));
  expect((await demoBackend.listImports(user, true))[0]?.writeDetails).toEqual({
    conflictCount: 1,
    skippedWithdrawalPairs: 1,
    supersededWithdrawalFees: 0,
  });
  expect(first).toMatchObject({
    upserted: 1,
    skippedWithdrawalPairs: 1,
    conflicts: ['canonical:wallet:move'],
  });
  const feeId = 'canonical:wallet:move:fee';
  expect((await demoBackend.listEvents(user, { eventId: feeId, limit: 1 })).data).toEqual([]);
  const restore = await upload(
    [
      header + ',ledger_format,account',
      '2025-01-01T00:00:00Z,fee,' + feeId + ',,,ETH,0.03,svdt-ledger-v1,wallet',
    ].join('\n'),
    'restored',
  );
  expect(restore.upserted).toBe(1);
  const blocked = await upload([header, out.replace('ETH,1', 'ETH,8') + 'BTC,0.1'].join('\n'));
  expect(blocked).toMatchObject({ upserted: 0, skippedWithdrawalPairs: 1, conflicts: [feeId] });
  const receipt = (await demoBackend.listImports(user)).find((row) => row.id === blocked.importId);
  expect(receipt?.hasConflictReport).toBe(true);
  expect(receipt).not.toHaveProperty('conflictLocations');
  expect(await (await demoBackend.exportImportConflicts(user, blocked.importId)).text()).toBe(
    'issue,source_line,first_id_line,pair_member\r\nother_account,2,,fee\r\n',
  );
  await expect(
    demoBackend.exportImportConflicts(user + '-other', blocked.importId),
  ).rejects.toMatchObject({ status: 404 });
  expect(
    (await demoBackend.listEvents(user, { eventId: 'canonical:wallet:move', limit: 1 })).data,
  ).toMatchObject([{ importId: first.importId, event: { sent: { quantity: '1' } } }]);
});

it('exports a single transaction only from its active demo scope', async () => {
  const user = 'exact-demo-export';
  const account = 'my-desk';
  const csv = [
    'timestamp,type,id,received_asset,received_quantity',
    '2025-01-01T00:00:00Z,deposit,a,BTC,1',
    '2025-01-01T00:00:00Z,deposit,aa,BTC,2',
  ].join('\n');
  await demoBackend.importCsv(user, {
    account,
    filename: 'private.csv',
    content: new TextEncoder().encode(csv),
  });
  const eventId = 'canonical:my-desk:a';
  const selected = await demoBackend.exportLedger(user, 'json', { eventId });
  const data = await selected.text();
  expect(JSON.parse(data)).toMatchObject({ filters: { eventId }, events: [{ id: eventId }] });
  expect(data).not.toContain('private.csv');
  expect(
    await (await demoBackend.exportLedger(user, 'json', { eventId, account: 'other' })).json(),
  ).toMatchObject({ events: [] });
  expect(
    await (await demoBackend.exportLedger(user + '2', 'json', { eventId })).json(),
  ).toMatchObject({ events: [] });
});

it('shows the actual number of withdrawn fees removed by a corrected demo import', async () => {
  const user = 'corrected-fee-receipt';
  const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
  const withdrawal = '2025-02-01T00:00:00Z,withdrawal,move,ETH,1,';
  const source = 'corrections-wallet';
  const upload = (csv: string, account = source) =>
    demoBackend.importCsv(user, {
      account,
      filename: 'ledger.csv',
      content: new TextEncoder().encode(csv),
    });
  const original = [header, withdrawal + 'BTC,0.001'].join('\n');
  const correction = [header, withdrawal + ','].join('\n');
  const before = await demoBackend.getLedgerSummary(user);
  const initial = await upload(original);
  expect(await demoBackend.getLedgerSummary(user)).toEqual({
    eventCount: before.eventCount + 2,
    sourceAccountCount: before.sourceAccountCount + 1,
  });
  const feeId = `canonical:${source}:move:fee`;
  const lookup = () => demoBackend.listEvents(user, { eventId: feeId, limit: 1 });
  const exportedFees = await (
    await demoBackend.exportLedger(user, 'csv', { kind: 'fee', account: source })
  ).text();
  const duplicate = await upload([header, withdrawal + ',', withdrawal + ','].join('\n'));
  expect(duplicate.conflicts).toEqual([`canonical:${source}:move`]);
  expect((await lookup()).data).toHaveLength(1);
  const fixed = await upload(correction);
  expect((await lookup()).data).toEqual([]);
  expect(fixed.supersededWithdrawalFees).toBe(1);
  expect(await demoBackend.getLedgerSummary(user)).toEqual({
    eventCount: before.eventCount + 1,
    sourceAccountCount: before.sourceAccountCount + 1,
  });
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  const blocked = await upload(exportedFees, 'other');
  expect(blocked.conflicts).toEqual([feeId]);
  const history = await demoBackend.listImports(user);
  expect(history.find((entry) => entry.id === initial.importId)?.upserted).toBe(2);
  expect(history.find((entry) => entry.id === blocked.importId)?.upserted).toBe(0);
  const archive = await (await demoBackend.exportLedger(user, 'json')).json();
  expect(archive).not.toHaveProperty('imports.0.upserted');
  expect(archive).not.toHaveProperty('imports.0.writeDetails');
  expect(archive).not.toHaveProperty('imports.0.hasConflictReport');
  expect(history.find((row) => row.id === duplicate.importId)?.writeDetails).toEqual({
    conflictCount: 1,
    skippedWithdrawalPairs: 0,
    supersededWithdrawalFees: 0,
  });
  expect(history.find((row) => row.id === fixed.importId)?.writeDetails).toEqual({
    conflictCount: 0,
    skippedWithdrawalPairs: 0,
    supersededWithdrawalFees: 1,
  });
  expect(archive).not.toHaveProperty('imports.0.warnings');
  expect(archive.events.length).toBeGreaterThan(0);
  for (const row of archive.events)
    expect(Object.keys(row).sort()).toEqual([
      'accountName',
      'event',
      'id',
      'importId',
      'importerId',
      'occurredAt',
    ]);
  await upload(exportedFees);
  expect((await upload(correction)).supersededWithdrawalFees).toBe(0);
  expect((await lookup()).data).toHaveLength(1);
});

it('continues after the last visible event when imports change the preceding page', async () => {
  const user = 'changing-pages';
  const account = 'pagination';
  const list = (cursor?: string) =>
    demoBackend.listEvents(user, {
      account,
      kind: 'income',
      limit: 2,
      includeTotal: true,
      ...(cursor && { cursor }),
    });
  const upload = (lines: string[]) =>
    demoBackend.importCsv(user, {
      account,
      filename: 'changes.csv',
      content: new TextEncoder().encode(
        [
          'timestamp,type,id,sent_asset,sent_quantity,received_asset,received_quantity',
          ...lines.map((line) => '2025-01-01T00:00:00Z,' + line),
        ].join('\n'),
      ),
    });
  const income = (id: string) => 'income,' + id + ',,,ETH,1';
  const withdrawal = (id: string) => 'withdrawal,' + id + ',ETH,1,,';
  await upload(['b', 'c', 'd', 'e'].map(income));
  const first = await list();
  expect(first.data.map((row) => row.id)).toEqual([
    'canonical:pagination:b',
    'canonical:pagination:c',
  ]);
  expect(first.nextCursor).toBeTruthy();
  const cursor = first.nextCursor!;
  await upload([income('a')]);
  const nextIds = ['canonical:pagination:d', 'canonical:pagination:e'];
  const next = await list(cursor);
  expect(next.total).toBe(5);
  expect(next.data.map((row) => row.id)).toEqual(nextIds);
  await upload([withdrawal('b'), withdrawal('c')]);
  const corrected = await list(cursor);
  expect(corrected.total).toBe(3);
  expect(corrected.data.map((row) => row.id)).toEqual(nextIds);
  expect(corrected.nextCursor).toBeNull();
  const legacy = await list('2');
  expect(legacy.data.map((row) => row.id)).toEqual(['canonical:pagination:e']);
  await upload([withdrawal('d'), withdrawal('e')]);
  expect(await list(cursor)).toMatchObject({ data: [], total: 1, nextCursor: null });
});

it('rejects unreadable demo page links while allowing valid dates with no following events', async () => {
  const list = (cursor: string) => demoBackend.listEvents('invalid-page', { limit: 1, cursor });
  for (const cursor of [
    'incomplete',
    'not-a-date/event',
    '2025-02-30T00:00:00.000Z/event',
    '2025-01-01T00:00:00.000Z/',
  ]) {
    await expect(list(cursor)).rejects.toMatchObject({ status: 400, code: 'invalid_request' });
  }
  expect(await list('2099-01-01T00:00:00.000Z/example/id')).toMatchObject({
    data: [],
    nextCursor: null,
  });
});

it('finds either transfer wallet across the import account in list and selection downloads', async () => {
  const user = 'wallet-filter-demo';
  await demoBackend.importCsv(user, {
    account: 'bundle',
    filename: 'wallets.csv',
    content: new TextEncoder().encode(
      [
        'timestamp,type,id,account,to_account,sent_asset,sent_quantity,received_asset,received_quantity',
        '2025-01-01T00:00:00Z,transfer,in,other,desk,BTC,1,,',
        '2025-01-02T00:00:00Z,income,unrelated,other,,,,ETH,1',
        '2025-01-03T00:00:00Z,transfer,out,desk,other,BTC,1,,',
      ].join('\n'),
    ),
  });
  const selection = { account: 'bundle', wallet: 'desk' };
  const page = await demoBackend.listEvents(user, { ...selection, limit: 1, includeTotal: true });
  expect(page).toMatchObject({ total: 2, data: [{ id: 'canonical:bundle:in' }] });
  const download = await (await demoBackend.exportLedger(user, 'json', selection)).json();
  expect(download.filters).toEqual(selection);
  expect(download.events.map((e: { id: string }) => e.id)).toEqual([
    'canonical:bundle:in',
    'canonical:bundle:out',
  ]);
});

it('rejects a stale transfer correction after rematching and keeps its undo history', async () => {
  const user = 'demo-stale-transfer-target';
  const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
  const upload = (account: string, line: string) =>
    demoBackend.importCsv(user, {
      account,
      filename: 'moves.csv',
      content: new TextEncoder().encode(header + '\n' + line),
    });
  await upload('sender', '2025-02-01T10:00:00Z,withdrawal,TEST,1,,,w>1');
  await upload('first', '2025-02-01T11:00:00Z,deposit,,,TEST,0.99,d1');
  const oldPair = 'transfer:canonical:sender:w>1>canonical:first:d1';
  const action = { type: 'set_unit_price', asset: 'TEST', unitPrice: '1' } as const;
  const saved = await demoBackend.addOverride(user, { eventId: oldPair, action });
  await upload('closer', '2025-02-01T10:05:00Z,deposit,,,TEST,0.99,d2');

  await expect(demoBackend.addOverride(user, { eventId: oldPair, action })).rejects.toMatchObject({
    status: 422,
    code: 'unknown_event',
  });
  expect(await demoBackend.listOverrides(user)).toEqual([saved]);
  await demoBackend.addOverride(user, {
    eventId: oldPair,
    action: { type: 'revoke', overrideId: saved.id },
  });
  const replacement = await demoBackend.addOverride(user, {
    eventId: 'transfer:canonical:sender:w>1>canonical:closer:d2',
    action,
  });
  expect(await demoBackend.listOverrides(user)).toHaveLength(3);
  expect(replacement.eventId).toBe('transfer:canonical:sender:w>1>canonical:closer:d2');
});

it('links a rejected GMO execution to the older demo trade until it is replaced', async () => {
  const user = 'gmo-warning-links';
  const header =
    '日時,精算区分,日本円受渡金額,約定ID,建玉ID,銘柄名,取引区分,売買区分,約定数量,約定金額,注文手数料,レバレッジ手数料';
  const fill = '2025/02/01 12:29,取引所現物取引,12170,7001,,BTC,,売,0.001,12171,1,';
  const upload = (...rows: string[]) =>
    demoBackend.importCsv(user, {
      account: 'venue',
      filename: 'statement.csv',
      content: new TextEncoder().encode([header, ...rows].join('\n')),
    });
  await upload(fill);
  const receipt = await upload(fill.replace('7001', '123'), fill.replace('12170', '0'));
  const read = () => demoBackend.getImportWarnings(user, receipt.importId, 0, 10);
  expect(receipt.warnings).toMatchObject([
    { line: 3, previousEventIds: ['gmo:venue:exchange:7001'] },
  ]);
  expect((await read()).data).toEqual(receipt.warnings);
  await upload(fill);
  expect((await read()).data[0]).not.toHaveProperty('previousEventIds');
});

it('filters demo history and files by movements, excluding valuation currencies', async () => {
  const user = 'demo-asset-filter';
  const account = 'asset-file';
  const csv = [
    'timestamp,type,id,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,value,value_currency',
    '2025-01-01T00:00:00Z,trade,a,ETH,1,BTC,1,SOL,0.01,80,USD',
    '2025-01-02T00:00:00Z,income,b,,,SOL,1,,,50,USD',
    '2025-01-03T00:00:00Z,fee,c,,,,,SOL,1,,',
  ].join('\n');
  await demoBackend.importCsv(user, {
    account,
    filename: 'demo.csv',
    content: new TextEncoder().encode(csv),
  });
  for (const [asset, total] of [
    ['fiat:USD', 0],
    ['SOL', 3],
    ['BTC', 1],
    ['ETH', 1],
  ] as const) {
    const page = await demoBackend.listEvents(user, {
      account,
      asset,
      limit: 1,
      includeTotal: true,
    });
    expect(page.total).toBe(total);
    const selection = await demoBackend.exportLedger(user, 'json', { account, asset });
    expect(((await selection.json()) as { events: unknown[] }).events).toHaveLength(total);
  }
});

it('bounds demo totals, source lookups and downloads by the first and last local year', async () => {
  const user = 'bounded-demo';
  const account = 'range';
  await demoBackend.importCsv(user, {
    account,
    filename: 'years.csv',
    content: new TextEncoder().encode(
      [
        'timestamp,type,id,received_asset,received_quantity',
        '2024-12-31T14:59:59.999Z,income,old,BTC,1',
        '2024-12-31T15:00:00Z,income,first,BTC,2',
        '2025-12-31T15:00:00Z,income,new,BTC,3',
      ].join('\n'),
    ),
  });
  const filters = { account, fromYear: '2025', throughYear: '2025', timeZone: 'Asia/Tokyo' };
  const list = { ...filters, limit: 1, includeTotal: true };
  expect(await demoBackend.listEvents(user, list)).toMatchObject({
    total: 1,
    data: [{ id: 'canonical:range:first' }],
  });
  expect(
    await demoBackend.listEvents(user, {
      ...list,
      eventId: 'canonical:range:old',
      includeSourceRows: true,
    }),
  ).toMatchObject({ total: 0, data: [] });
  expect(await (await demoBackend.exportLedger(user, 'json', filters)).json()).toMatchObject({
    filters,
    events: [{ id: 'canonical:range:first' }],
  });
  expect(
    (await (await demoBackend.exportLedger(user, 'csv', filters)).text()).trim().split('\n'),
  ).toHaveLength(2);
});

it('applies the same local year cutoff to demo pages, event details and downloads', async () => {
  const user = 'year-end-demo';
  const account = 'year-end-file';
  const csv = [
    'timestamp,type,id,received_asset,received_quantity',
    '2023-01-01T00:00:00Z,income,old,BTC,1',
    '2025-12-31T15:00:00Z,income,new,BTC,1',
  ].join('\n');
  await demoBackend.importCsv(user, {
    account,
    filename: 'demo.csv',
    content: new TextEncoder().encode(csv),
  });
  const filters = { account, throughYear: '2025', timeZone: 'Asia/Tokyo' };
  const page = await demoBackend.listEvents(user, { ...filters, limit: 1, includeTotal: true });
  expect(page).toMatchObject({
    total: 1,
    nextCursor: null,
    data: [{ id: 'canonical:year-end-file:old' }],
  });
  expect(
    (
      await demoBackend.listEvents(user, {
        ...filters,
        limit: 1,
        eventId: 'canonical:year-end-file:new',
      })
    ).data,
  ).toEqual([]);
  const json = await demoBackend.exportLedger(user, 'json', filters);
  expect(await json.json()).toMatchObject({
    filters,
    events: [{ id: 'canonical:year-end-file:old' }],
  });
  const csvFile = await demoBackend.exportLedger(user, 'csv', filters);
  expect((await csvFile.text()).trim().split('\n')).toHaveLength(2);
});

it.each([
  ['brokerage', '注文ID,通貨,売/買,数量,指値価格,売買日時', '700,btc,買,1,20,2025/02/01 12:00:00'],
  [
    'execution',
    '注文id,取引id,通貨ペア,現物/信用,タイプ,売/買,数量,価格,実現損益,発生手数料,実現手数料,実現利息,m/t,取引日時',
    '21,700,btc_jpy,現物,limit,buy,1,20,,0,0,,maker,2025/02/01 12:00:00',
  ],
])(
  'links a withheld bitbank %s to the right earlier entry until replacement',
  async (kind, header, row) => {
    const user = 'bitbank-warning-' + kind;
    const upload = (account: string, ...rows: string[]) =>
      demoBackend.importCsv(user, {
        account,
        filename: 'synthetic.csv',
        content: new TextEncoder().encode([header, ...rows].join('\n')),
      });
    await upload('venue', row);
    const unsupported = row.replace(/,(買|buy),/, ',?,');
    const rejected = await upload('venue', unsupported);
    expect(rejected.upserted).toBe(0);
    expect(rejected.warnings).toMatchObject([
      { code: 'unsupported_type', previousEventIds: [`bitbank:${kind}:venue:700`] },
    ]);
    const saved = () => demoBackend.getImportWarnings(user, rejected.importId, 0, 1);
    expect((await saved()).data).toEqual(rejected.warnings);
    const bad = row.replace(',20,', ',invalid,');
    expect((await upload('other', bad)).warnings[0]).not.toHaveProperty('previousEventIds');
    const receipt = await upload('venue', row.replace('700', '701'), bad);
    const read = () => demoBackend.getImportWarnings(user, receipt.importId, 0, 10);
    const warning = receipt.warnings.find((w) => w.line === 3);
    expect(warning).toMatchObject({
      code: 'invalid_number',
      messageJa: expect.any(String),
      previousEventIds: [`bitbank:${kind}:venue:700`],
    });
    expect((await read()).data).toEqual(receipt.warnings);
    await upload('venue', row);
    expect((await saved()).data[0]).not.toHaveProperty('previousEventIds');
    expect((await read()).data.find((w) => w.line === 3)).not.toHaveProperty('previousEventIds');
  },
);

it('links a BitTrade warning only to a previous order of the same account and report type', async () => {
  const user = 'bittrade-receipt';
  const header = '処理時間,通貨ペア,方向,約定量,約定価格,基軸通貨,約定総額,決済通貨,注文ID';
  const buy = '2025/1/1 0:01:00,btc/jpy,買い,0.002,8000000,btc,16000,jpy,700';
  const upload = (row: string, account = 'venue') =>
    demoBackend.importCsv(user, {
      account,
      filename: 'synthetic.csv',
      content: new TextEncoder().encode([header, row].join('\n')),
    });
  await upload(buy);
  const bad = buy.replace('買い', '予約');
  expect((await upload(bad, 'other')).warnings[0]).not.toHaveProperty('previousEventIds');
  const receipt = await upload('\n' + bad);
  expect(receipt.warnings).toMatchObject([
    { line: 3, code: 'unsupported_type', previousEventIds: ['bittrade:brokerage:venue:700'] },
  ]);
  const read = async () =>
    (await demoBackend.getImportWarnings(user, receipt.importId, 0, 10)).data[0];
  expect(await read()).toEqual(receipt.warnings[0]);
  await upload(buy);
  expect(await read()).not.toHaveProperty('previousEventIds');
});

it('exports lines across saved demo pages and excludes private details', async () => {
  const user = 'saved-warning-export';
  const rows = Array.from({ length: 55 }, (_, i) => `${i},btc,買,1,20,2025/02/01 12:00:00`);
  rows.push('700,btc,予約,1,20,2025/02/01 12:00:00');
  const { importId } = await demoBackend.importCsv(user, {
    account: 'personal',
    filename: 'private.csv',
    content: new TextEncoder().encode(
      ['注文ID,通貨,売/買,数量,指値価格,売買日時', ...rows].join('\n'),
    ),
  });
  const all = await demoBackend.exportImportWarnings(user, importId);
  const countsByCode = { assumption: 55, unsupported_type: 1 };
  const page = await demoBackend.getImportWarnings(user, importId, 50, 1, 'assumption');
  // The page crosses the server/client boundary for the JSON download button.
  expect(Object.getPrototypeOf(page.countsByCode!)).toBe(Object.prototype);
  expect(page).toMatchObject({
    total: 55,
    countsByCode,
  });
  expect(await demoBackend.getImportWarnings(user, importId, 0, 1, 'invalid_number')).toMatchObject(
    {
      total: 0,
      countsByCode,
      data: [],
    },
  );
  const header = 'issue,source_line\r\n';
  const last = 'unsupported_type,57\r\n';
  expect(await demoBackend.getImportWarnings(user, importId, 0, 1, undefined, 57)).toMatchObject({
    line: 57,
    total: 1,
    countsByCode,
    data: [{ line: 57, code: 'unsupported_type' }],
  });
  expect(await (await demoBackend.exportImportWarnings(user, importId, undefined, 57)).text()).toBe(
    header + last,
  );
  expect(
    await (await demoBackend.exportImportWarnings(user, importId, 'assumption', 57)).text(),
  ).toBe(header);
  expect(await all.text()).toBe(
    header +
      rows
        .slice(0, -1)
        .map((_, i) => `assumption,${i + 2}\r\n`)
        .join('') +
      last,
  );
  expect(
    await (await demoBackend.exportImportWarnings(user, importId, 'unsupported_type')).text(),
  ).toBe(header + last);
  expect(
    await (await demoBackend.exportImportWarnings(user, importId, 'invalid_timestamp')).text(),
  ).toBe(header);
  await expect(demoBackend.exportImportWarnings('other', importId)).rejects.toMatchObject({
    status: 404,
  });
});

it('keeps the original CSV available only when the transaction detail asks for it', async () => {
  const user = 'deposit-source';
  const account = 'deposit-wallet';
  const csv =
    'timestamp,type,id,received_asset,received_quantity\n2025-02-01T00:00:00Z,deposit,arrival,ETH,1';
  await demoBackend.importCsv(user, {
    account,
    filename: 'ledger.csv',
    content: new TextEncoder().encode(csv),
  });
  const query = { eventId: 'canonical:deposit-wallet:arrival', limit: 1 };
  const detail = await demoBackend.listEvents(user, { ...query, includeSourceRows: true });
  expect(detail.data[0]?.sourceRows?.rows[0]?.fields).toContain('arrival');
  const lookup = await demoBackend.listEvents(user, query);
  expect(lookup.data[0]?.event.timestamp).toBe('2025-02-01T00:00:00Z');
  expect(lookup.data[0]).not.toHaveProperty('sourceRows');
});

it('keeps a provisional sale out of the shared read-only demo ledger', async () => {
  vi.stubEnv('SVDT_PUBLIC_DEMO', '1');
  try {
    const user = 'public-sale-example';
    expect(demoBackend.readOnly).toBe(true);
    const before = await demoBackend.getLedgerSummary(user);
    const settings = { jurisdiction: 'us', taxYear: 2025 } as const;
    const original = await demoBackend.calculate(user, settings);
    const preview = await demoBackend.previewSale(user, {
      jurisdiction: 'us',
      currency: 'USD',
      asOf: '2025-06-15T12:00:00Z',
      quantity: '1',
      proceeds: '110',
      sellingFee: '2',
      accountId: 'empty-wallet',
      asset: 'UNHELD',
    });
    expect(preview).toMatchObject({
      hypothetical: true,
      replayedTrades: 0,
      gain: '108',
      basisShortfall: true,
      holdingPeriodGains: { unknown: '108' },
    });
    expect(await demoBackend.getLedgerSummary(user)).toEqual(before);
    expect(await demoBackend.calculate(user, settings)).toEqual(original);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps a corrected deposit separate across reports, previews and transfer price checks', async () => {
  const user = 'demo-basis-before-transfer';
  const upload = (account: string, line: string) =>
    demoBackend.importCsv(user, {
      account,
      filename: 'wallet.csv',
      content: new TextEncoder().encode(
        'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id\n' + line,
      ),
    });
  await upload('safe', '2025-02-01T11:00:00Z,deposit,,,TEST,1,d');
  const basis = await demoBackend.addOverride(user, {
    eventId: 'canonical:safe:d',
    action: {
      type: 'set_cost_basis',
      costBasis: '180',
      currency: 'USD',
      acquiredAt: '2022-01-01T00:00:00Z',
    },
  });
  await upload('desk', '2025-02-01T10:00:00Z,withdrawal,TEST,1,,,w');
  const report = () => demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2025 });
  const pair = 'transfer:canonical:desk:w>canonical:safe:d';
  const price = {
    type: 'set_unit_price',
    asset: 'TEST',
    unitPrice: '120',
    currency: 'USD',
  } as const;
  expect((await report()).transferMatches.some((m) => m.transferId === pair)).toBe(false);
  await expect(
    demoBackend.addOverride(user, { eventId: pair, action: price }),
  ).rejects.toMatchObject({ status: 422, code: 'unknown_event' });
  const sale = await demoBackend.previewSale(user, {
    jurisdiction: 'us',
    currency: 'USD',
    accountId: 'safe',
    asset: 'TEST',
    quantity: '1',
    proceeds: '260',
    asOf: '2025-02-01T11:00:00Z',
  });
  expect(sale).toMatchObject({ costBasis: '180', gain: '80', holdingPeriodGains: { long: '80' } });
  expect(await demoBackend.listOverrides(user)).toEqual([basis]);
  await demoBackend.addOverride(user, {
    eventId: basis.eventId,
    action: { type: 'revoke', overrideId: basis.id },
  });
  const after = await report();
  expect(after.transferMatches.some((m) => m.transferId === pair)).toBe(true);
  expect(after.overrides.map((o) => o.status)).toEqual(['revoked', 'applied']);
});

it('applies only the first matched source correction from a demo report', async () => {
  const user = 'guarded-transfer-demo';
  const report = await demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2026 });
  const { ledger, overrides } = report.provenance!.inputs;
  const { transferId, withdrawalId, depositId } = report.transferMatches[0]!;
  const match = { transferId, ledger, overrides, currency: 'USD' } as const;
  const write = () =>
    demoBackend.addOverride(user, {
      match,
      eventId: depositId,
      action: { type: 'set_cost_basis', costBasis: '0', currency: 'USD' },
    });
  const row = await write();
  expect(row).not.toHaveProperty('match');
  await expect(write()).rejects.toMatchObject({ status: 409, code: 'match_changed' });
  await expect(
    demoBackend.addOverride(user, {
      match,
      eventId: withdrawalId,
      action: { type: 'classify_withdrawal', as: 'spent' },
    }),
  ).rejects.toMatchObject({ status: 409, code: 'match_changed' });
});
