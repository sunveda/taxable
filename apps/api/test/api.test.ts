import { z } from '@hono/zod-openapi';
import * as db from '@svdt/db';
import { compareArchiveSummaries, compareUploadSummaries } from '../src/verification-comparison';
import { compareLedgerExports } from '../src/ledger-comparison';
import { LedgerExport } from '../src/ledger-export';
import { importCsv as parseExchangeCsv, parseCsvRecords } from '@svdt/importers';
import {
  CalculationSchema,
  DisposalPreviewResult,
  ArchiveVerification,
  UploadVerification,
  EventPageSchema,
  OverrideSchema,
  OverrideListSchema,
  ImportListSchema,
  ImportSchema,
  WarningPageSchema,
  OpeningBalanceMeta,
  OpeningBalancePage,
  ReportComparison,
  SavedCalculationPage,
  PriceSnapshotMeta,
} from '../src/schemas';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { digest, verifyReport } from '../src/report-provenance';
import { compareReports } from '../src/report-comparison';
import { checkFigureEvidence } from '../src/report-figure-evidence';
import { FigureExplanation, explainSavedFigure } from '../src/report-explanation';
import {
  explainJapaneseDisposalTotal,
  explainJapaneseTotal,
  JapaneseTotalExplanation,
  explainUsOrdinaryIncome,
  UsOrdinaryIncomeExplanation,
  UsTermTotalExplanation,
  explainUsTermTotal,
} from '../src/record-total-explanation';
import { FormTotalExplanation } from '../src/form-total-explanation';
import {
  createApiKey,
  createDatabase,
  createTenant,
  migrate,
  saveCalculation,
  saveImport,
  withTenant,
  type Database,
} from '@svdt/db';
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
}, 30000);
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

describe('hypothetical disposal preview', () => {
  const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
  const proposal = {
    jurisdiction: 'us',
    accountId: 'wallet',
    asset: 'BTC',
    quantity: '1.5',
    proceeds: '450',
    currency: 'USD',
    sellingFee: '15',
    asOf: '2025-06-01T12:00:00Z',
  };
  const simulate = (owner: string, changes = {}, key = keyA) =>
    call('POST', '/v1/users/' + owner + '/preview-disposal', {
      key,
      json: { ...proposal, ...changes },
    });

  it('executes both published OpenAPI examples with a seeded ledger', async () => {
    const route = '/v1/users/{userId}/preview-disposal';
    type Examples = Record<'usFifo' | 'jpMovingAverage', { value: unknown }>;
    type RequestBody = {
      required: boolean;
      content: { 'application/json': { examples: Examples } };
    };
    const document = (await (await call('GET', '/v1/openapi.json', { key: null })).json()) as {
      paths: Record<typeof route, { post: { requestBody: RequestBody } }>;
    };
    const request = document.paths[route].post.requestBody;
    expect(request.required).toBe(true);
    const examples = request.content['application/json'].examples;
    const owner = await newUser();
    const url = route.replace('{userId}', owner);
    expect((await call('POST', url)).status).toBe(400);
    const imported = await importCsv(
      owner,
      [
        header,
        '2025-01-01T00:00:00Z,trade,USD,400,BTC,1,us-buy',
        '2025-01-01T00:00:00Z,trade,JPY,40000,ETH,1,jp-buy',
      ].join('\n'),
      'wallet',
    );
    expect(imported.status).toBe(201);
    for (const [example, expected] of [
      [
        examples.usFifo,
        { reportingCurrency: 'USD', costBasis: '100', sellingCosts: '2.5', gain: '147.5' },
      ],
      [
        examples.jpMovingAverage,
        { reportingCurrency: 'JPY', costBasis: '20000', sellingCosts: '0', gain: '10000' },
      ],
    ] as const) {
      const response = await call('POST', url, { json: example.value });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ hypothetical: true, ...expected });
    }
  });

  it('quotes FIFO lot terms and fees after same-instant sales without changing the ledger or archive', async () => {
    const owner = await newUser();
    expect(
      (
        await importCsv(
          owner,
          [
            header,
            '2023-01-01T12:00:00Z,trade,USD,200,BTC,2,old',
            '2025-01-01T12:00:00Z,trade,USD,200,BTC,1,recent',
            '2025-06-01T12:00:00Z,trade,BTC,1,USD,250,zz-sale',
            '2025-07-01T12:00:00Z,trade,USD,8000,BTC,1,later',
          ].join('\n'),
          'wallet',
        )
      ).status,
    ).toBe(201);
    const events = '/v1/users/' + owner + '/events';
    const archive = '/v1/users/' + owner + '/calculations';
    const ledgerBefore = await (await call('GET', events)).json();
    const reportBefore = await calculate(owner);
    const preview = await simulate(owner);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('Cache-Control')).toContain('no-store');
    const result = await preview.json();
    expect(result).toMatchObject({
      hypothetical: true,
      taxYear: 2025,
      proceeds: '450',
      sellingCosts: '15',
      costBasis: '200',
      gain: '235',
      holdingPeriodGains: { long: '190', short: '45', unknown: null },
      basisShortfall: false,
      lines: [
        {
          lotId: 'canonical:wallet:old#0',
          acquisitionEventId: 'canonical:wallet:old',
          quantity: '1',
          costBasis: '100',
          sellingCosts: '10',
          term: 'long',
        },
        {
          lotId: 'canonical:wallet:recent#0',
          acquisitionEventId: 'canonical:wallet:recent',
          quantity: '0.5',
          costBasis: '100',
          sellingCosts: '5',
          term: 'short',
        },
      ],
    });
    expect(await (await simulate(owner, { proceeds: '165' })).json()).toMatchObject({
      gain: '-50',
      holdingPeriodGains: { long: '0', short: '-50', unknown: null },
    });
    expect(await (await simulate(owner)).json()).toEqual(result);
    expect(await (await call('GET', events)).json()).toEqual(ledgerBefore);
    expect(await calculate(owner)).toEqual(reportBefore);
    expect(await (await call('GET', archive)).json()).toMatchObject({ data: [] });
  });

  it('replays a complete earlier schedule and refuses later, missing or synthetic trades', async () => {
    const owner = await newUser();
    const csv = [
      header,
      '2024-01-01T12:00:00Z,trade,USD,100,BTC,1,old',
      '2025-01-01T12:00:00Z,trade,USD,200,BTC,1,new',
      '2025-06-01T12:00:00Z,trade,BTC,1,USD,250,zz-sale',
    ].join('\n');
    expect((await importCsv(owner, csv, 'wallet')).status).toBe(201);
    const choice = {
      eventId: 'canonical:wallet:zz-sale',
      accountId: 'wallet',
      asset: 'BTC',
      reference: 'fictional-order',
      lots: [{ lotId: 'canonical:wallet:new#0', quantity: '1' }],
    };
    const settings = { quantity: '1', specificIdentifications: [choice] };
    const before = await calculate(owner);
    expect(await (await simulate(owner, { quantity: '1' })).json()).toMatchObject({
      costBasis: '200',
      gain: '235',
      replayedTrades: 0,
    });
    const replay = await simulate(owner, settings);
    expect(replay.status).toBe(200);
    const body = await replay.json();
    expect(body).toMatchObject({
      costBasis: '100',
      gain: '335',
      replayedTrades: 1,
      holdingPeriodGains: { long: '335', short: null },
      lines: [{ lotId: 'canonical:wallet:old#0' }],
    });
    expect(JSON.stringify(body)).not.toContain(choice.reference);
    expect(body).not.toHaveProperty('withoutSelections');
    const comparison = await simulate(owner, { ...settings, compareWithoutSelections: true });
    expect(comparison.status).toBe(200);
    const paired = await comparison.json();
    expect(paired).toEqual({
      ...DisposalPreviewResult.parse(body),
      withoutSelections: await (await simulate(owner, { quantity: '1' })).json(),
    });
    expect(paired).toMatchObject({
      withoutSelections: {
        costBasis: '200',
        gain: '235',
        holdingPeriodGains: { short: '235', long: null },
        replayedTrades: 0,
        lines: [{ lotId: 'canonical:wallet:new#0' }],
      },
    });
    expect(JSON.stringify(paired)).not.toContain(choice.reference);
    for (const bad of [
      { compareWithoutSelections: true },
      { ...settings, compareWithoutSelections: true, asOf: '2025-06-01T11:59:59.999Z' },
      { ...settings, asOf: '2025-06-01T11:59:59.999Z' },
      { ...settings, specificIdentifications: [choice, { ...choice, eventId: 'missing' }] },
      {
        ...settings,
        specificIdentifications: [{ ...choice, eventId: choice.eventId + ':preview' }],
      },
      {
        ...settings,
        specificIdentifications: [{ ...choice, lots: [{ lotId: 'missing', quantity: '1' }] }],
      },
      { ...settings, jurisdiction: 'jp', currency: 'JPY' },
    ]) {
      const failure = await simulate(owner, bad);
      expect(failure.status).toBe(422);
      expect(await failure.json()).toMatchObject({ error: { code: 'invalid_lot_identification' } });
    }
    expect(await calculate(owner)).toEqual(before);
    expect(await (await call('GET', '/v1/users/' + owner + '/calculations')).json()).toMatchObject({
      data: [],
    });
  });

  it('reports the effective asset method and tax year at the same instant across jurisdictions', async () => {
    const owner = await newUser();
    const asOf = '2024-12-31T15:05:00Z';
    const us = await simulate(owner, {
      asOf,
      timeZone: 'America/Los_Angeles',
      methods: {
        default: 'FIFO',
        byAsset: { BTC: 'HIFO' },
      },
    });
    expect(us.status).toBe(200);
    expect(await us.json()).toMatchObject({
      costBasisMethod: 'HIFO',
      taxYear: 2024,
      timeZone: 'America/Los_Angeles',
    });
    const jp = await simulate(owner, {
      asOf,
      jurisdiction: 'jp',
      currency: 'JPY',
      timeZone: 'America/Los_Angeles',
      methods: { default: 'FIFO' },
    });
    expect(jp.status).toBe(200);
    expect(await jp.json()).toMatchObject({
      costBasisMethod: 'TOTAL_AVERAGE',
      taxYear: 2025,
      timeZone: 'Asia/Tokyo',
      issues: expect.arrayContaining([expect.objectContaining({ kind: 'method_not_allowed' })]),
    });
  });

  it('uses the Tokyo tax year and excludes later purchases from the Japanese total average', async () => {
    const owner = await newUser();
    expect(
      (
        await importCsv(
          owner,
          [
            header,
            '2024-12-31T15:00:00Z,trade,JPY,200,BTC,2,first',
            '2024-12-31T16:00:00Z,trade,JPY,1800,BTC,2,later',
          ].join('\n'),
          'wallet',
        )
      ).status,
    ).toBe(201);
    const response = await simulate(owner, {
      jurisdiction: 'jp',
      asOf: '2024-12-31T15:05:00Z',
      quantity: '1',
      proceeds: '400',
      sellingFee: '0',
      currency: 'JPY',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      taxYear: 2025,
      timeZone: 'Asia/Tokyo',
      holdingPeriodGains: null,
      costBasis: '100',
      gain: '300',
      basisShortfall: false,
      lines: [
        {
          lotId: null,
          term: null,
          averageBasis: {
            method: 'TOTAL_AVERAGE',
            openingQuantity: '0',
            openingCost: '0',
            acquiredQuantity: '2',
            acquiredCost: '200',
            unitCost: '100',
          },
        },
      ],
    });
  });

  it('explains both Japanese methods using only the cost allocated to supported units', async () => {
    const owner = await newUser();
    const csv = [
      header,
      '2024-12-01T00:00:00Z,trade,JPY,200.00000000000002,BTC,2,opening',
      '2025-01-05T00:00:00Z,trade,BTC,1,JPY,300,earlier-sale',
      '2025-02-01T00:00:00Z,trade,JPY,400.00000000000004,BTC,1,bought',
      '2025-12-01T00:00:00Z,trade,JPY,9000,BTC,1,future',
    ].join('\n');
    expect((await importCsv(owner, csv, 'wallet')).status).toBe(201);
    const proposal = {
      jurisdiction: 'jp',
      currency: 'JPY',
      quantity: '3',
      proceeds: '900',
      sellingFee: '0',
    };
    for (const [method, basis, evidence] of [
      [
        'MOVING_AVERAGE',
        '500.00000000000005',
        { poolQuantity: '2', poolCost: '500.00000000000005' },
      ],
      [
        'TOTAL_AVERAGE',
        '400.00000000000004',
        {
          openingQuantity: '2',
          openingCost: '200.00000000000002',
          acquiredQuantity: '1',
          acquiredCost: '400.00000000000004',
          unitCost: '200.00000000000002',
        },
      ],
    ] as const) {
      const response = await simulate(owner, { ...proposal, methods: { default: method } });
      expect(response.status).toBe(200);
      const result = (await response.json()) as { lines: Record<string, unknown>[] };
      expect(result).toMatchObject({
        costBasis: basis,
        basisShortfall: true,
        lines: [
          {
            quantity: '2',
            costBasis: basis,
            basisShortfall: false,
            acquisitionEventId: null,
            averageBasis: { method, ...evidence },
          },
          { quantity: '1', costBasis: '0', basisShortfall: true, acquisitionEventId: null },
        ],
      });
      expect(result).toMatchObject({
        issues: expect.arrayContaining([
          expect.objectContaining({ kind: 'negative_balance', sourceEventIds: [] }),
        ]),
      });
      expect(result.lines[1]).not.toHaveProperty('averageBasis');
    }
  });

  it('follows an undated deposit across accounts and applies only the current recorded acquisition date', async () => {
    const owner = await newUser();
    const csv =
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id,cost_basis,cost_basis_currency';
    expect(
      (
        await importCsv(
          owner,
          [
            csv,
            '2025-01-15T12:00:00Z,deposit,,,BTC,1,received,100,USD',
            '2025-03-01T10:00:00Z,withdrawal,BTC,1,,,sent,,',
          ].join('\n'),
          'exchange',
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await importCsv(
          owner,
          [csv, '2025-03-01T11:00:00Z,deposit,,,BTC,1,moved,,'].join('\n'),
          'wallet',
        )
      ).status,
    ).toBe(201);
    const quote = async () =>
      (await simulate(owner, { quantity: '1', proceeds: '300', sellingFee: '0' })).json();
    const unknown = {
      gain: '200',
      issues: expect.arrayContaining([
        expect.objectContaining({
          kind: 'missing_acquisition_date',
          sourceEventIds: ['canonical:exchange:received'],
          asset: 'BTC',
          params: expect.objectContaining({ quantity: '1', asset: 'BTC' }),
          message: expect.stringContaining('their holding period is unknown'),
        }),
      ]),
      basisShortfall: false,
      holdingPeriodGains: { short: null, long: null, unknown: '200' },
      lines: [
        {
          lotId: expect.stringContaining('>'),
          acquisitionEventId: 'canonical:exchange:received',
          acquiredAt: null,
          term: null,
          basisShortfall: false,
        },
      ],
    };
    expect(await quote()).toMatchObject(unknown);
    const eventId = 'canonical:exchange:received';
    const override = (action: unknown) =>
      call('POST', '/v1/users/' + owner + '/overrides', { json: { eventId, action } });
    const correction = await override({
      type: 'set_cost_basis',
      costBasis: '100',
      acquiredAt: '2023-02-01T12:00:00Z',
    });
    expect(correction.status).toBe(201);
    const corrected = await quote();
    expect(corrected).toMatchObject({
      issues: expect.not.arrayContaining([
        expect.objectContaining({ kind: 'missing_acquisition_date' }),
      ]),
      gain: '200',
      holdingPeriodGains: { long: '200', short: null, unknown: null },
      lines: [{ term: 'long' }],
    });
    const { id } = (await correction.json()) as { id: string };
    expect((await override({ type: 'revoke', overrideId: id })).status).toBe(201);
    expect(await quote()).toMatchObject(unknown);
  });

  it('keeps recorded and unsupported quantities separate on the same proposed sale', async () => {
    const owner = await newUser();
    expect(
      (
        await importCsv(
          owner,
          [header, '2023-01-01T00:00:00Z,trade,USD,120,BTC,1,old'].join('\n'),
          'wallet',
        )
      ).status,
    ).toBe(201);
    const result = await simulate(owner, { quantity: '2', proceeds: '220', sellingFee: '20' });
    expect(await result.json()).toMatchObject({
      gain: '80',
      holdingPeriodGains: { long: '-20', short: null, unknown: '100' },
      lines: [
        { term: 'long', gain: '-20' },
        { term: null, acquiredAt: null, gain: '100', basisShortfall: true },
      ],
    });
  });

  it('flags only the units that came from a transfer shortfall, even after another transfer', async () => {
    const owner = await newUser();
    const ledger = async (account: string, rows: string[]) =>
      expect((await importCsv(owner, [header, ...rows].join('\n'), account)).status).toBe(201);
    await ledger('exchange', [
      '2023-01-01T00:00:00Z,trade,USD,120,BTC,1,purchase',
      '2025-02-01T12:00:00Z,withdrawal,BTC,2,,,outbound',
    ]);
    await ledger('middle', [
      '2025-02-01T12:05:00Z,deposit,,,BTC,2,inbound',
      '2025-03-01T12:00:00Z,withdrawal,BTC,2,,,forward',
    ]);
    await ledger('wallet', ['2025-03-01T12:05:00Z,deposit,,,BTC,2,received']);
    for (const [accountId, asOf] of [
      ['middle', '2025-02-02T00:00:00Z'],
      ['wallet', '2025-03-02T00:00:00Z'],
    ]) {
      const response = await simulate(owner, {
        accountId,
        asOf,
        quantity: '2',
        proceeds: '400',
        sellingFee: '0',
      });
      expect(response.status).toBe(200);
      const preview = (await response.json()) as { issues: { kind: string }[] };
      expect(preview.issues.filter((issue) => issue.kind === 'negative_balance')).toEqual([
        expect.objectContaining({
          sourceEventIds: ['canonical:exchange:outbound', 'canonical:middle:inbound'],
        }),
      ]);
      expect(preview).toMatchObject({
        basisShortfall: true,
        costBasis: '120',
        gain: '280',
        lines: [
          {
            quantity: '1',
            costBasis: '120',
            basisShortfall: false,
            term: 'long',
            acquisitionEventId: 'canonical:exchange:purchase',
          },
          {
            quantity: '1',
            costBasis: '0',
            basisShortfall: true,
            lotId: expect.any(String),
            acquisitionEventId: null,
            acquiredAt: null,
            term: null,
          },
        ],
      });
    }
    // An explicit zero basis completes the source history without changing the gain.
    const deposit = [
      'timestamp,type,received_asset,received_quantity,id,cost_basis,cost_basis_currency',
      '2024-01-01T00:00:00Z,deposit,BTC,1,recorded-zero,0,USD',
    ].join('\n');
    expect((await importCsv(owner, deposit, 'exchange')).status).toBe(201);
    const repaired = await simulate(owner, { quantity: '2', proceeds: '400', sellingFee: '0' });
    expect(await repaired.json()).toMatchObject({
      basisShortfall: false,
      costBasis: '120',
      gain: '280',
      lines: [
        { costBasis: '120', basisShortfall: false },
        { costBasis: '0', basisShortfall: false },
      ],
    });
  });

  it('does not borrow a holding period from a different lot with the same computed ID', async () => {
    const owner = await newUser();
    const csv =
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id,cost_basis,cost_basis_currency';
    // Lot IDs include the original event ID and transfer path. Both kinds of component
    // can contain separators supplied by an imported ledger.
    const opaqueId = 'old#0>transfer:canonical:exchange:sent>canonical:wallet:moved';
    expect(
      (
        await importCsv(
          owner,
          [
            csv,
            '2023-01-01T00:00:00Z,trade,USD,120,BTC,1,old,,',
            '2025-03-01T10:00:00Z,withdrawal,BTC,1,,,sent,,',
            '2025-04-01T10:00:00Z,deposit,,,BTC,1,' + opaqueId + ',100,USD',
          ].join('\n'),
          'exchange',
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await importCsv(
          owner,
          [csv, '2025-03-01T11:00:00Z,deposit,,,BTC,1,moved#1,,'].join('\n'),
          'wallet',
        )
      ).status,
    ).toBe(201);
    const result = await simulate(owner, {
      accountId: 'exchange',
      quantity: '1',
      proceeds: '300',
      sellingFee: '0',
    });
    expect(await result.json()).toMatchObject({
      gain: '200',
      holdingPeriodGains: { short: null, long: null, unknown: '200' },
      lines: [
        {
          lotId: 'canonical:exchange:' + opaqueId + '#1',
          acquiredAt: null,
          term: null,
          acquisitionEventId: null,
        },
      ],
    });
  });

  it('uses the selected price snapshot and current price corrections for earned assets', async () => {
    const owner = await newUser();
    expect(
      (
        await importCsv(
          owner,
          'timestamp,type,received_asset,received_quantity,income_type,id\n2025-04-02T10:00:00Z,income,BTC,2,staking,reward',
          'wallet',
        )
      ).status,
    ).toBe(201);
    const snapshot = await call('POST', '/v1/users/' + owner + '/price-snapshots', {
      json: {
        quotes: [
          {
            asset: 'BTC',
            currency: 'USD',
            source: 'fixture',
            timestamp: '2025-04-02T10:00:00Z',
            unitPrice: '30',
          },
        ],
      },
    });
    expect(snapshot.status).toBe(201);
    const priceSnapshotId = PriceSnapshotMeta.parse(await snapshot.json()).id;
    expect(await (await simulate(owner, { priceSnapshotId })).json()).toMatchObject({
      costBasis: '45',
      gain: '390',
    });
    const correction = await call('POST', '/v1/users/' + owner + '/overrides', {
      json: {
        eventId: 'canonical:wallet:reward',
        action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '50' },
      },
    });
    expect(correction.status).toBe(201);
    expect(await (await simulate(owner, { priceSnapshotId })).json()).toMatchObject({
      costBasis: '75',
      gain: '360',
    });
    expect((await simulate(await newUser(), { priceSnapshotId })).status).toBe(404);
  });

  it('respects ownership, validates the proposal and flags incomplete basis', async () => {
    const owner = await newUser();
    expect((await simulate(owner, {}, keyB)).status).toBe(404);
    for (const change of [
      { quantity: '0' },
      { proceeds: '-1' },
      { sellingFee: '-2' },
      { asset: 'fiat:USD' },
      { archiveReportId: '0'.repeat(64) },
    ])
      expect((await simulate(owner, change)).status).toBe(400);
    expect((await simulate(owner, { currency: 'JPY' })).status).toBe(422);
    expect((await simulate(owner, { asOf: '1900-01-01T12:00:00Z' })).status).toBe(422);
    const position = {
      accountId: 'wallet',
      asset: 'BTC',
      asOf: '2025-07-01T12:00:00Z',
      lots: [{ acquiredAt: '2024-01-01T12:00:00Z', costBasis: '60', quantity: '1.5' }],
    };
    const opening = await call('POST', '/v1/users/' + owner + '/opening-balances', {
      json: { currency: 'USD', positions: [position] },
    });
    expect(opening.status).toBe(201);
    const openingBalanceId = OpeningBalanceMeta.parse(await opening.json()).id;
    expect(await (await simulate(owner, { openingBalanceId })).json()).toMatchObject({
      basisShortfall: true,
      holdingPeriodGains: { long: null, short: null, unknown: '435' },
      lines: [
        {
          lotId: null,
          basisShortfall: true,
          acquiredAt: null,
          term: null,
          acquisitionEventId: null,
        },
      ],
      issues: expect.arrayContaining([
        expect.objectContaining({ kind: 'negative_balance', asset: 'BTC' }),
      ]),
    });
    expect(
      await (await simulate(owner, { openingBalanceId, asOf: position.asOf })).json(),
    ).toMatchObject({
      basisShortfall: false,
      costBasis: '60',
      lines: [
        {
          acquisitionEventId: null,
          acquiredAt: new Date(position.lots[0]!.acquiredAt).toISOString(),
        },
      ],
    });
    expect((await simulate(await newUser(), { openingBalanceId })).status).toBe(404);
  });
});

describe('meta', () => {
  it('serves health and an OpenAPI 3.1 document without auth', async () => {
    expect(await (await call('GET', '/v1/health', { key: null })).json()).toEqual({ ok: true });
    const doc = (await (await call('GET', '/v1/openapi.json', { key: null })).json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(doc.openapi).toBe('3.1.0');
    expect(doc).toMatchObject({
      components: {
        schemas: {
          DisposalPreviewRequest: {
            properties: { compareWithoutSelections: { type: 'boolean' } },
          },
          DisposalPreview: {
            properties: {
              withoutSelections: { properties: { gain: { type: 'string' } } },
              lines: { items: { required: expect.arrayContaining(['acquisitionEventId']) } },
              issues: {
                items: {
                  required: expect.arrayContaining(['kind', 'asset', 'message', 'params']),
                  properties: {
                    params: { type: 'object', additionalProperties: { type: 'string' } },
                  },
                },
              },
            },
          },
          SavedCalculationComparison: {
            properties: {
              changes: {
                items: {
                  oneOf: [
                    { required: ['path', 'change', 'after'] },
                    { required: ['path', 'change', 'before'] },
                    { required: ['path', 'change', 'before', 'after'] },
                  ],
                },
              },
            },
          },
        },
      },
    });
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/v1/users',
        '/v1/users/{userId}/imports',
        '/v1/users/{userId}/overrides',
        '/v1/users/{userId}/preview-disposal',
        '/v1/users/{userId}/calculations',
        '/v1/users/{userId}/calculations/{reportId}/compare',
        '/v1/users/{userId}/calculations/{reportId}/explain',
        '/v1/users/{userId}/calculations/{reportId}/sources',
      ]),
    );
  });
});

it('asks which equally specific exchange format to use before creating ledger entries', async () => {
  const owner = await newUser();
  const csv = [
    '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,通貨1,通貨1数量,通貨2,通貨2数量,timestamp,type',
    '2025/01/01 12:00:00,受取,BTC,1,,,ETH,2,,,2025-01-01T00:00:00Z,deposit',
  ].join('\n');
  const response = await importCsv(owner, csv);
  expect(response.status).toBe(422);
  const formats = ['jp.industry-standard.csv.v1', 'bitflyer.trade-history.csv.v1'];
  expect(await response.json()).toMatchObject({
    error: { code: 'ambiguous_format', matchingImporterIds: formats },
  });
  for (const collection of ['imports', 'events']) {
    expect(await (await call('GET', `/v1/users/${owner}/${collection}`)).json()).toMatchObject({
      data: [],
    });
  }
  for (const [importerId, asset, quantity] of [
    [formats[0], 'BTC', '1'],
    [formats[1], 'ETH', '2'],
  ]) {
    const retry = await call(
      'POST',
      `/v1/users/${owner}/imports?account=${asset}&importerId=${importerId}`,
      { body: csv },
    );
    expect(retry.status).toBe(201);
    expect(await retry.json()).toMatchObject({
      importer: { id: importerId },
      upserted: 1,
      warnings: [],
    });
    const ledger = await call('GET', `/v1/users/${owner}/events?account=${asset}`);
    expect(await ledger.json()).toMatchObject({
      data: [{ event: { received: { asset, quantity } } }],
    });
  }
});

it('explains the selected format when a different supported file is uploaded', async () => {
  const user = await newUser();
  const url = `/v1/users/${user}/imports?account=wallet&importerId=kraken.ledgers.csv.v1`;
  const wrong = await call('POST', url, { body: CSV });
  expect(wrong.status).toBe(422);
  expect(await wrong.json()).toMatchObject({
    error: {
      code: 'unknown_format',
      message: expect.stringContaining('refid, time, type, asset, amount, fee'),
    },
  });
  expect(await (await call('GET', `/v1/users/${user}/imports`)).json()).toMatchObject({ data: [] });
  const corrected = await call('POST', url, {
    body: 'txid,refid,time,type,asset,amount,fee\nL,D,2025-01-01 00:00:00,deposit,ETH,2,0',
  });
  expect(corrected.status).toBe(201);
});

it.each([
  {
    format: 'canonical',
    header: 'timestamp,type,received_asset,received_quantity',
    row: '2025-01-01T00:00:00Z,deposit,BTC,2',
    column: 'received_quantity',
  },
  {
    format: 'Coinbase',
    header: 'Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal',
    row: '2025-01-01T00:00:00Z,Buy,BTC,2,USD,20',
    column: 'Quantity Transacted',
  },
  {
    format: 'Kraken',
    header: 'txid,refid,time,type,asset,amount,fee',
    row: 'L1,D1,2025-01-01 00:00:00,deposit,ETH,2,0',
    column: 'amount',
  },
  {
    format: 'Japanese industry standard',
    header: '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量',
    row: '2025/01/01 12:00:00,受取,ETH,2,,',
    column: '増加数量',
  },
  {
    format: 'bitFlyer',
    header: '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量',
    row: '2025/01/01 12:00:00,受取,ETH,2,,',
    column: '通貨1数量',
  },
])(
  'rejects ambiguous $format quantities before writing and accepts the corrected upload',
  async ({ header, row, column }) => {
    const user = await newUser();
    const invalid = await importCsv(
      user,
      'preamble\n' + header + ', ' + column + ' \n' + row + ',999',
    );
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({
      error: { code: 'duplicate_csv_column', line: 2, column },
    });
    for (const resource of ['imports', 'events']) {
      expect(await (await call('GET', `/v1/users/${user}/${resource}`)).json()).toMatchObject({
        data: [],
      });
    }
    const retry = await importCsv(user, header + '\n' + row);
    expect(retry.status).toBe(201);
    expect(await retry.json()).toMatchObject({ upserted: 1, warnings: [] });
  },
);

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
  it('rejects a malformed quoted amount atomically, reports its record line and permits a corrected retry', async () => {
    const userId = await newUser();
    const body = CSV.replace('BTC,0.01,,,,,t3', 'BTC,"0.0"1,,,,,private-value');
    const result = await importCsv(userId, body);
    expect(result.status).toBe(422);
    const issue = await result.json();
    expect(issue).toMatchObject({ error: { code: 'invalid_csv_quote', line: 4 } });
    expect(JSON.stringify(issue)).not.toContain('private-value');
    for (const collection of ['imports', 'events']) {
      const list = await call('GET', `/v1/users/${userId}/${collection}`);
      expect(list.status).toBe(200);
      expect(await list.json()).toMatchObject({ data: [] });
    }
    expect((await importCsv(userId, CSV)).status).toBe(201);
  });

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

  it('imports SBI spot trades across layout changes without counting an execution twice', async () => {
    const user = await newUser();
    const header =
      '約定日時,取引番号,取引区分,銘柄,注文先（自己または委託の別）,売買,数量,約定レート,建玉損益,建玉損益（円）,取引手数料,レバレッジ手数料,決済損益（円）,円転レート';
    const second = header.replace('レバレッジ手数料', 'ファンディングレート（円）');
    const buy = '2025/1/1 0:01:02,90071992547409931,現物,BTC/JPY,自己,買,0.002,8000000,,,0,,,';
    const sell =
      '2025/12/31 23:58:30,90071992547409932,現物取引,btc_jpy,委託,売り,0.001,"10,000,000",0,-,10円,0,0,1';
    const send = async (head: string, rows: string[], account = 'sbi') => {
      const response = await importCsv(user, [head, ...rows].join('\n'), account);
      expect(response.status).toBe(201);
      return ImportSchema.parse(await response.json());
    };
    expect(await send(header, [buy, sell])).toMatchObject({
      upserted: 2,
      importer: { status: 'unverified' },
    });
    expect(await send(second, [sell])).toMatchObject({ upserted: 1, conflicts: [] });
    const invalid = sell.replace('10円', '10');
    expect((await send(second, [invalid], 'other')).warnings[0]).not.toHaveProperty(
      'previousEventIds',
    );
    const held = await send(header, [invalid]);
    expect(held).toMatchObject({
      upserted: 0,
      warnings: [
        { code: 'invalid_number', previousEventIds: ['sbi-vc:spot:sbi:90071992547409932'] },
      ],
    });
    const saved = async () =>
      WarningPageSchema.parse(
        await (await call('GET', `/v1/users/${user}/imports/${held.importId}/warnings`)).json(),
      ).data[0];
    expect(await saved()).toEqual(held.warnings[0]);
    await send(second, [sell]);
    expect(await saved()).not.toHaveProperty('previousEventIds');
    const response = await call('POST', `/v1/users/${user}/calculations`, {
      json: { jurisdiction: 'jp', taxYear: 2025 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      disposals: [{ asset: 'BTC', gain: '1990' }],
      issues: [],
    });
  });

  it('keeps BitTrade orders separate across reports, deduplicates overlaps and links withheld fees', async () => {
    const user = await newUser();
    const broker = '処理時間,通貨ペア,方向,約定量,約定価格,基軸通貨,約定総額,決済通貨,注文ID';
    const exchange =
      '処理時間,注文ステータス,通貨ペア,方向,約定量,約定価格,決済通貨,約定総額,基軸通貨,手数料,通貨単位,注文ID';
    const buy = '2025/1/1 0:01:00,btc/jpy,買い,0.002,8000000,btc,16000,jpy,700';
    const sell = '2025/12/31 23:55:00,指値,BTC/JPY,売り,0.001,10000000,JPY,10000,BTC,10,JPY,700';
    const send = async (header: string, row: string, account = 'venue') => {
      const response = await importCsv(user, [header, row].join('\n'), account);
      expect(response.status).toBe(201);
      return ImportSchema.parse(await response.json());
    };
    const bad = sell.replace('10,JPY', '10,ETH');
    expect(await send(broker, buy)).toMatchObject({
      upserted: 1,
      importer: { status: 'unverified' },
    });
    expect((await send(exchange, bad)).warnings[0]).not.toHaveProperty('previousEventIds');
    expect(await send(exchange, sell)).toMatchObject({ upserted: 1, conflicts: [] });
    await send(exchange, '\n' + sell);
    expect((await send(exchange, bad, 'other')).warnings[0]).not.toHaveProperty('previousEventIds');
    const rejected = await send(exchange, bad);
    expect(rejected).toMatchObject({
      upserted: 0,
      warnings: [
        { line: 2, code: 'unrecognized_row', previousEventIds: ['bittrade:exchange:venue:700'] },
      ],
    });
    const saved = async () =>
      WarningPageSchema.parse(
        await (await call('GET', `/v1/users/${user}/imports/${rejected.importId}/warnings`)).json(),
      ).data[0];
    expect(await saved()).toEqual(rejected.warnings[0]);
    await send(exchange, sell);
    expect(await saved()).not.toHaveProperty('previousEventIds');
    const response = await call('POST', `/v1/users/${user}/calculations`, {
      json: { jurisdiction: 'jp', taxYear: 2025 },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      disposals: [{ asset: 'BTC', gain: '1990' }],
      issues: [],
    });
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

  it('filters before pagination and keeps exact source lookups scoped to the selection', async () => {
    const user = await newUser();
    const other = await newUser();
    for (const [id, account] of [
      [user, 'first'],
      [user, 'second'],
      [other, 'first'],
    ] as const) {
      expect((await importCsv(id, CSV, account)).status).toBe(201);
    }
    const url = `/v1/users/${user}/events`;
    const list = async (query: string) => {
      const res = await call('GET', url + '?' + query);
      expect(res.status).toBe(200);
      const page = (await res.json()) as { data: { id: string }[]; nextCursor: string | null };
      return { ids: page.data.map(({ id }) => id), cursor: page.nextCursor };
    };
    expect((await list('kind=external_withdrawal')).ids).toEqual([
      'canonical:first:t3',
      'canonical:second:t3',
    ]);
    expect((await list('account=second')).ids).toEqual([
      'canonical:second:t1',
      'canonical:second:t2',
      'canonical:second:t3',
    ]);
    const filter = 'account=second&kind=trade&limit=1';
    const page = await list(filter);
    expect(page.ids).toEqual(['canonical:second:t1']);
    expect(page.cursor).toEqual(expect.any(String));
    expect(await list(filter + '&cursor=' + encodeURIComponent(page.cursor!))).toEqual({
      ids: ['canonical:second:t2'],
      cursor: null,
    });
    expect(await list('account=first&eventId=canonical:second:t2&includeSourceRows=true')).toEqual({
      ids: [],
      cursor: null,
    });
    expect(await list('account=absent&kind=trade')).toEqual({ ids: [], cursor: null });
    expect((await call('GET', url + '?kind=typo')).status).toBe(400);
    expect((await call('GET', url + '?' + filter, { key: keyB })).status).toBe(404);
  });

  it('returns only the selected event’s original cells when explicitly requested', async () => {
    const user = await newUser();
    const other = await newUser();
    const header = 'txid,refid,time,type,subtype,aclass,asset,wallet,amount,fee,balance,note';
    const fixture = (note: string) =>
      [
        'Export preamble',
        header,
        'L1,D1,2024-06-01 17:40:00,deposit,,currency,XXBT,spot,1,0,1,unrelated',
        'L2,T1,2025-03-01 12:00:00,trade,,currency,XXBT,spot,-1,0,0,"first, leg\ncontinued"',
        'L3,T1,2025-03-01 12:00:00,trade,,currency,ZUSD,spot,90000,90,89910,' + note,
      ].join('\n');
    expect((await importCsv(user, fixture('old'), 'exchange')).status).toBe(201);
    expect((await importCsv(other, fixture('private'), 'exchange')).status).toBe(201);
    const updatedImport = await importCsv(user, fixture(' updated '), 'exchange');
    expect(updatedImport.status).toBe(201);
    const updatedId = ImportSchema.parse(await updatedImport.json()).importId;
    const path = `/v1/users/${user}/events`;
    const exact = path + '?eventId=kraken:exchange:T1';
    for (const url of [path, exact]) {
      const body = (await (await call('GET', url)).json()) as { data: object[] };
      expect(body.data.length).toBeGreaterThan(0);
      for (const row of body.data) {
        expect(row).not.toHaveProperty('sourceRows');
        expect(row).toHaveProperty('importId', updatedId);
      }
    }
    const url = exact + '&includeSourceRows=true';
    const response = await call('GET', url);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      data: [
        expect.objectContaining({
          sourceRows: {
            header: header.split(','),
            rows: [
              {
                line: 4,
                fields: [
                  'L2',
                  'T1',
                  '2025-03-01 12:00:00',
                  'trade',
                  '',
                  'currency',
                  'XXBT',
                  'spot',
                  '-1',
                  '0',
                  '0',
                  'first, leg\ncontinued',
                ],
              },
              {
                line: 6,
                fields: [
                  'L3',
                  'T1',
                  '2025-03-01 12:00:00',
                  'trade',
                  '',
                  'currency',
                  'ZUSD',
                  'spot',
                  '90000',
                  '90',
                  '89910',
                  ' updated ',
                ],
              },
            ],
          },
        }),
      ],
      nextCursor: null,
    });
    expect((await call('GET', url, { key: keyB })).status).toBe(404);
    expect((await call('GET', path + '?includeSourceRows=true')).status).toBe(400);
    expect((await call('GET', url + '&cursor=anything')).status).toBe(400);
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
        evidence: {
          asset: 'BTC',
          fromAccountId: 'coinbase',
          toAccountId: 'ledger',
          withdrawnAt: '2025-03-01T10:00:00Z',
          depositedAt: '2025-03-01T11:00:00Z',
          sentQuantity: '0.02',
          receivedQuantity: '0.0199',
          feeQuantity: '0.0001',
        },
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

    // Both legs exist, but the matcher selected d1 over the later deposit.
    await importCsv(
      userId,
      'timestamp,type,received_asset,received_quantity,id\n2025-03-01T12:00:00Z,deposit,BTC,0.0199,d2\n',
      'other-wallet',
    );
    const stale = await call('POST', `/v1/users/${userId}/overrides`, {
      json: { eventId: 'transfer:canonical:coinbase:w1>canonical:other-wallet:d2', action: price },
    });
    expect(stale.status).toBe(422);
    expect(await stale.json()).toMatchObject({ error: { code: 'unknown_event' } });
    const history = await call('GET', `/v1/users/${userId}/overrides`);
    expect(((await history.json()) as { data: unknown[] }).data).toHaveLength(1);

    const imports = (await (await call('GET', `/v1/users/${userId}/imports`)).json()) as {
      data: { accountName: string; stats: { imported: number } }[];
    };
    expect(imports.data.map((i) => [i.accountName, i.stats.imported])).toEqual([
      ['other-wallet', 1],
      ['ledger', 1],
      ['coinbase', 2],
    ]);
  });
});

describe('saved import warnings', () => {
  it('returns warnings from both Kraken parsing passes in CSV line order', async () => {
    const userId = await newUser();
    const ledger = [
      'refid,time,type,asset,amount,fee',
      'group,2025-01-01 00:00:00,mystery,ETH,1,0',
      'other,invalid,staking,ETH,2,0',
      'group,2025-01-02 00:00:00,mystery,ETH,3,0',
    ].join('\n');
    const res = await importCsv(userId, ledger, 'kraken');
    expect(res.status).toBe(201);
    const { warnings, importId } = (await res.json()) as {
      warnings: { line: number; code: string }[];
      importId: string;
    };
    expect(warnings.map(({ line, code }) => [line, code])).toEqual([
      [2, 'unknown_type'],
      [3, 'invalid_timestamp'],
      [4, 'unknown_type'],
    ]);
    const saved = await call(
      'GET',
      `/v1/users/${userId}/imports/${importId}/warnings?offset=1&limit=1`,
    );
    expect(await saved.json()).toMatchObject({ total: 3, data: [warnings[1]] });
  });

  it('returns an empty breakdown for a clean receipt', async () => {
    const owner = await newUser();
    const { importId } = (await (await importCsv(owner, CSV)).json()) as { importId: string };
    const res = await call('GET', `/v1/users/${owner}/imports/${importId}/warnings`);
    expect(await res.json()).toMatchObject({ total: 0, countsByCode: {}, data: [] });
  });

  it('filters the complete receipt by code before counting or paging', async () => {
    const userId = await newUser();
    const other = await newUser();
    const rows = Array.from({ length: 55 }, (_, i) => `bad-${i},trade,USD,1,BTC,1,,,ts${i}`);
    rows.splice(1, 0, '2025-06-01T10:00:00Z,mystery,USD,1,BTC,1,,,unknown1');
    rows.push('2025-06-02T10:00:00Z,mystery,USD,1,BTC,1,,,unknown2');
    const uploaded = await importCsv(userId, [CSV.trimEnd(), ...rows].join('\n'));
    expect(uploaded.status).toBe(201);
    const { importId, warnings } = (await uploaded.json()) as {
      importId: string;
      warnings: { code: string; line: number | null; message: string }[];
    };
    const path = (owner: string) => `/v1/users/${owner}/imports/${importId}/warnings`;
    const expected = warnings.filter((row) => row.code === 'unknown_type');
    const countsByCode = { invalid_timestamp: 55, unknown_type: 2 };
    expect(expected).toHaveLength(2);
    expect(expected[1]!.line).toBeGreaterThan(50);
    const read = async (query: string) => {
      const res = await call('GET', path(userId) + query);
      expect(res.status).toBe(200);
      return await res.json();
    };
    const line = expected[1]!.line!;
    expect(await read(`?line=${line}&limit=1`)).toMatchObject({
      line,
      total: 1,
      countsByCode,
      data: [expected[1]],
    });
    expect(await read(`?line=${line}&code=invalid_timestamp`)).toMatchObject({
      line,
      total: 0,
      countsByCode,
      data: [],
    });
    expect((await call('GET', path(other) + '?line=2')).status).toBe(404);
    for (const query of [
      '?line=0',
      '?line=01',
      '?line=-3',
      '?line=2.0',
      '?line=1e2',
      '?line=2&line=3',
      '?line=',
    ]) {
      expect((await call('GET', path(userId) + query)).status).toBe(400);
      expect((await call('GET', path(userId) + '.csv' + query)).status).toBe(400);
    }
    expect(await read('?code=unknown_type&offset=1&limit=1')).toMatchObject({
      countsByCode,
      code: 'unknown_type',
      total: 2,
      data: [expected[1]],
    });
    expect(await read('?code=unknown_type&offset=2')).toMatchObject({
      countsByCode,
      code: 'unknown_type',
      total: 2,
      data: [],
    });
    expect(await read('?code=assumption')).toMatchObject({
      countsByCode,
      code: 'assumption',
      total: 0,
      data: [],
    });
    expect(await read('')).not.toHaveProperty('code');
    expect(await read('')).toMatchObject({ total: 57, countsByCode });
    expect((await call('GET', path(userId) + '?code=unknown')).status).toBe(400);
    expect((await call('GET', path(other) + '?code=unknown_type')).status).toBe(404);
    expect((await call('GET', path(userId) + '?code=unknown_type', { key: keyB })).status).toBe(
      404,
    );
  });

  it('exports every matching warning without ledger or receipt details', async () => {
    const owner = await newUser();
    const other = await newUser();
    const rows = Array.from({ length: 105 }, (_, i) => `bad-${i},trade,USD,1,BTC,1,,,private-${i}`);
    rows.splice(1, 0, '2025-06-01T10:00:00Z,mystery,USD,1,BTC,1,,,other');
    const receipt = ImportSchema.parse(
      await (await importCsv(owner, [CSV.split('\n')[0], ...rows].join('\n'))).json(),
    );
    const path = (user: string) => `/v1/users/${user}/imports/${receipt.importId}/warnings.csv`;
    const res = await call('GET', path(owner) + '?code=invalid_timestamp');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('x-svdt-warning-code')).toBe('invalid_timestamp');
    const header = 'issue,source_line\r\n';
    const invalid = rows.flatMap((row, i) =>
      row.startsWith('bad-') ? [`invalid_timestamp,${i + 2}\r\n`] : [],
    );
    expect(await res.text()).toBe(header + invalid.join(''));
    const selected = await call('GET', path(owner) + '?line=3');
    expect(selected.headers.get('x-svdt-warning-line')).toBe('3');
    expect(await selected.text()).toBe(header + 'unknown_type,3\r\n');
    expect(await (await call('GET', path(owner) + '?code=invalid_timestamp&line=3')).text()).toBe(
      header,
    );
    const all = await call('GET', path(owner));
    expect(all.headers.get('x-svdt-warning-code')).toBe('all');
    expect(await all.text()).toBe(
      header + invalid[0] + 'unknown_type,3\r\n' + invalid.slice(1).join(''),
    );
    expect(await (await call('GET', path(owner) + '?code=assumption')).text()).toBe(header);
    for (const query of [
      '?code=other',
      '?code=',
      '?code=assumption&code=unknown_type',
      '?offset=50',
    ])
      expect((await call('GET', path(owner) + query)).status).toBe(400);
    expect((await call('GET', path(other))).status).toBe(404);
    expect((await call('GET', path(owner), { key: keyB })).status).toBe(404);
  });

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
      countsByCode: { invalid_timestamp: 53 },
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

describe('reported broker statements', () => {
  const header = 'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage';
  const csv = header + '\r\nsale,BTC,0.125,2025-02-02,125.10,,noncovered';
  it('replays identical bytes, keeps corrected snapshots and isolates users and tenants', async () => {
    const user = await newUser();
    const other = await newUser();
    const route = (id: string) => `/v1/users/${id}/broker-statements`;
    const query = '?account=broker&taxYear=2025';
    const upload = (content: string) => call('POST', route(user) + query, { body: content });
    const [a, b] = await Promise.all([upload(csv), upload(csv)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const first = (await a.json()) as { id: string; sha256: string };
    expect(await b.json()).toMatchObject(first);
    expect(first.sha256).toBe(createHash('sha256').update(csv).digest('hex'));
    const corrected = await upload(csv.replace('125.10', '125.12'));
    expect(corrected.status).toBe(201);
    const revised = (await corrected.json()) as { id: string };
    expect(revised.id).not.toBe(first.id);
    const read = (id: string, statement: string, key: string | null = keyA) =>
      call('GET', route(id) + '/' + statement, { key });
    expect(await (await read(user, first.id)).json()).toMatchObject({
      lines: [{ sourceLine: 2, proceeds: '125.10', costBasis: null }],
    });
    expect(await (await read(user, revised.id)).json()).toMatchObject({
      lines: [{ proceeds: '125.12' }],
    });
    expect((await read(other, first.id)).status).toBe(404);
    expect((await read(user, first.id, keyB)).status).toBe(404);
    expect((await read(user, first.id, null)).status).toBe(401);
    expect((await call('POST', route(user) + query, { body: csv, key: keyB })).status).toBe(404);
    const bad = await upload(csv + '\ninvalid');
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ error: { code: 'invalid_statement', line: 3 } });
    const list = (await (await call('GET', route(user) + query)).json()) as {
      data: { id: string }[];
    };
    expect(list.data.map((s) => s.id).sort()).toEqual([first.id, revised.id].sort());
    for (const path of [
      route(user) + '?account=other&taxYear=2025',
      route(user) + '?account=broker&taxYear=2026',
      '/v1/users/' + user + '/events',
      '/v1/users/' + user + '/imports',
    ]) {
      expect(await (await call('GET', path)).json()).toMatchObject({ data: [] });
    }
    expect((await call('DELETE', '/v1/users/' + user)).status).toBe(204);
    expect((await read(user, first.id)).status).toBe(404);
  });
  it('downloads the exact uploaded bytes for each snapshot only within its owner scope', async () => {
    const user = await newUser();
    const other = await newUser();
    const path = (owner: string) => `/v1/users/${owner}/broker-statements`;
    const csv =
      '\uFEFF' +
      header +
      ',sale_transaction_id\r\nsale,"BTC",0.125,2025-02-02,125.10,,noncovered,"取引,123"\r\n';
    const corrected = csv.replace('125.10', '120.05');
    const upload = async (bytes: string) => {
      const response = await call('POST', path(user) + '?account=broker&taxYear=2025', {
        body: bytes,
      });
      expect(response.status).toBe(201);
      return (await response.json()) as { id: string; sha256: string };
    };
    const first = await upload(csv);
    const second = await upload(corrected);
    const source = (owner: string, id: string) => path(owner) + '/' + id + '/source';
    for (const [statement, text] of [
      [first, csv],
      [second, corrected],
    ] as const) {
      const file = await call('GET', source(user, statement.id));
      expect(file.status).toBe(200);
      expect(file.headers.get('content-disposition')).toBe(
        `attachment; filename="broker-statement-${statement.id}.csv"`,
      );
      expect(file.headers.get('content-type')).toBe('application/octet-stream');
      expect(file.headers.get('cache-control')).toContain('no-store');
      expect(file.headers.get('x-content-type-options')).toBe('nosniff');
      const bytes = Buffer.from(await file.arrayBuffer());
      expect(bytes).toEqual(Buffer.from(text, 'utf8'));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(statement.sha256);
      expect(file.headers.get('x-content-sha256')).toBe(statement.sha256);
    }
    expect((await call('GET', source(other, first.id))).status).toBe(404);
    expect((await call('GET', source(user, first.id), { key: keyB })).status).toBe(404);
    expect((await call('GET', source(user, first.id), { key: null })).status).toBe(401);
    expect((await call('GET', source(user, 'bad-id'))).status).toBe(400);
    expect((await call('DELETE', '/v1/users/' + user)).status).toBe(204);
    expect((await call('GET', source(user, first.id))).status).toBe(404);
  });
  it('pages statement metadata without duplicating or skipping snapshots', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/broker-statements?account=active&taxYear=2025';
    const ids: string[] = [];
    for (let n = 0; n < 51; n++) {
      const res = await call('POST', path, { body: csv.replace('125.10', String(n)) });
      expect(res.status).toBe(201);
      ids.push(((await res.json()) as { id: string }).id);
    }
    const first = await call('GET', path);
    expect(first.headers.get('cache-control')).toContain('no-store');
    const page = (await first.json()) as { data: { id: string }[]; nextCursor: string };
    expect(page.data).toHaveLength(50);
    const next = (await (
      await call('GET', path + '&cursor=' + page.nextCursor)
    ).json()) as typeof page;
    expect(next.nextCursor).toBeNull();
    expect([...page.data, ...next.data].map((s) => s.id)).toEqual(ids.sort());
  });
  it('enforces the media type, size and account and year parameters', async () => {
    const user = await newUser();
    const base = '/v1/users/' + user + '/broker-statements';
    const url = base + '?account=broker&taxYear=2025';
    expect((await call('POST', url, { body: csv, type: 'text/plain' })).status).toBe(415);
    expect((await call('POST', url, { body: 'a'.repeat(1024 * 1024 + 1) })).status).toBe(413);
    expect((await call('POST', base, { body: csv })).status).toBe(400);
    const res = await app.request(url, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + keyA, 'content-type': 'text/csv' },
      body: new Uint8Array([255]),
    });
    expect(res.status).toBe(422);
  });
});

describe('broker statement reconciliation through calculations', () => {
  it('compares the selected snapshot with the current scoped ledger and leaves tax totals intact', async () => {
    const user = await newUser(),
      other = await newUser();
    await importCsv(user);
    const base = '/v1/users/' + user;
    const brokerCsv =
      'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,basis_reported,sale_transaction_id\nsale,BTC,0.010,2025-06-01,905,500,covered,yes,0000008';
    const imported = await call('POST', base + '/broker-statements?account=coinbase&taxYear=2025', {
      body: brokerCsv,
    });
    expect(imported.status).toBe(201);
    const { id } = (await imported.json()) as { id: string };
    const req = { jurisdiction: 'us', taxYear: 2025 };
    const run = (path: string, json: unknown, key = keyA) =>
      call('POST', '/v1/users/' + path + '/calculations', { json, key });
    const before = (await (await run(user, req)).json()) as { summary: unknown };
    expect(before).not.toHaveProperty('reconciliation');
    const asked = { ...req, brokerStatementId: id };
    const response = await run(user, asked);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const calc = (await response.json()) as { summary: unknown };
    expect(calc.summary).toEqual(before.summary);
    expect(calc).toMatchObject({
      reconciliation: {
        statementId: id,
        statementSha256: createHash('sha256').update(brokerCsv).digest('hex'),
        accountName: 'coinbase',
        form8949Worksheet: {
          status: 'available',
          entries: [{ sourceLine: 2, status: 'needs_review', reason: 'proceeds_difference' }],
        },
        lines: [
          {
            sourceLine: 2,
            statuses: ['proceeds_mismatch', 'basis_mismatch'],
            engineProceeds: '900',
            engineBasis: '502.5',
            proceedsDifference: '5',
            basisDifference: '-2.5',
          },
        ],
      },
    });
    await importCsv(user, CSV.replace('USD,900,,,t2', 'USD,905,,,t2'));
    expect(await (await run(user, asked)).json()).toMatchObject({
      reconciliation: {
        form8949Worksheet: {
          entries: [
            {
              sourceLine: 2,
              status: 'verify_basis_correction',
              columns: {
                box: 'G',
                description: '0.01 BTC 0000008',
                costBasis: '500.00',
                adjustmentCode: 'B',
                adjustment: '-2.50',
                gain: '402.50',
              },
            },
          ],
        },
        lines: [{ sourceLine: 2, engineProceeds: '905', statuses: ['basis_mismatch'] }],
      },
    });
    expect((await run(other, asked)).status).toBe(404);
    expect((await run(user, asked, keyB)).status).toBe(404);
    expect((await run(user, { ...asked, taxYear: 2026 })).status).toBe(422);
    expect((await run(user, { ...asked, jurisdiction: 'jp' })).status).toBe(422);
  });
});

describe('2025 digital asset sales absent from all broker forms', () => {
  const run = (
    user: string,
    options: Record<string, unknown> = {},
    extra: Record<string, unknown> = {},
    key = keyA,
  ) =>
    call('POST', '/v1/users/' + user + '/calculations', {
      key,
      json: {
        jurisdiction: 'us',
        taxYear: 2025,
        unreportedSales: { accountName: 'coinbase', ...options },
        ...extra,
      },
    });
  async function read(user: string, options: Record<string, unknown> = {}) {
    const response = await run(user, options);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    return (
      (await response.json()) as {
        unreportedSalesWorksheet: {
          entries: {
            status: string;
            reviewKey?: string;
            disposalId: string;
            columns?: { box: string };
          }[];
          statementIds: string[];
          statementEvidence: { id: string; sha256: string; replacedBy: string | null }[];
        };
      }
    ).unreportedSalesWorksheet;
  }
  async function save(user: string, row: string, account = 'coinbase', year = 2025) {
    const response = await call(
      'POST',
      '/v1/users/' + user + '/broker-statements?account=' + account + '&taxYear=' + year,
      { body: 'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\n' + row },
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { id: string }).id;
  }
  it('drafts separate short- and long-term lots only after individual confirmations', async () => {
    const user = await newUser();
    const inputs =
      CSV.split('\n')[0] +
      '\n' +
      [
        '2023-01-02T12:00:00Z,trade,USD,40,BTC,1,,,a1',
        '2025-01-02T12:00:00Z,trade,USD,80,BTC,1,,,a2',
        '2025-06-02T01:00:00Z,trade,BTC,2,USD,202,USD,2,a3',
      ].join('\n');
    const imported = await importCsv(user, inputs);
    expect(imported.status).toBe(201);
    expect(ImportSchema.parse(await imported.json())).toMatchObject({ upserted: 3, warnings: [] });
    const initial = await read(user);
    expect(initial.statementIds).toEqual([]);
    expect(initial.statementEvidence).toEqual([]);
    expect(initial.entries.map((e) => e.status)).toEqual([
      'awaiting_confirmation',
      'awaiting_confirmation',
    ]);
    expect(initial.entries.some((e) => e.columns)).toBe(false);
    const confirmed = initial.entries.map((e) => ({
      reviewKey: e.reviewKey,
      saleTransactionId: '00009',
    }));
    const options = { confirmed };
    const draft = await read(user, options);
    expect(draft.entries).toMatchObject([
      {
        status: 'draft',
        columns: {
          box: 'L',
          description: '1 BTC 00009',
          dateAcquired: '2023-01-02',
          proceeds: '100.00',
          costBasis: '40.00',
          gain: '60.00',
          adjustmentCode: null,
          adjustment: null,
        },
      },
      {
        status: 'draft',
        columns: {
          box: 'I',
          description: '1 BTC 00009',
          dateAcquired: '2025-01-02',
          proceeds: '100.00',
          costBasis: '80.00',
          gain: '20.00',
          adjustmentCode: null,
          adjustment: null,
        },
      },
    ]);
    expect(await read(user, options)).toEqual(draft);
    expect(
      (await read(user, { confirmed: confirmed.slice(0, 1) })).entries.map((e) => e.status),
    ).toEqual(['draft', 'awaiting_confirmation']);
    expect((await run(user, { confirmed: [confirmed[0], confirmed[0]] })).status).toBe(422);
    expect((await run(user, options, { timeZone: 'Asia/Tokyo' })).status).toBe(422);
    expect((await run(user, options, {}, keyB)).status).toBe(404);
    expect((await run(user, { ...options, accountName: 'wallet' })).status).toBe(422);
    const other = await newUser();
    await importCsv(other, inputs);
    expect((await run(other, options)).status).toBe(422);
    expect((await run(user, {}, { jurisdiction: 'jp' })).status).toBe(422);
    expect((await run(user, {}, { taxYear: 2026 })).status).toBe(422);
    await importCsv(user, inputs.replace('USD,202,USD,2', 'USD,302,USD,2'));
    expect((await run(user, options)).status).toBe(422);
  });

  it('uses every current scoped statement, including a corrected version chosen by the caller', async () => {
    const user = await newUser(),
      other = await newUser();
    await importCsv(user);
    const initial = await read(user);
    const confirmed = [{ reviewKey: initial.entries[0]!.reviewKey }];
    const otherAccount = await save(user, 'sale,BTC,0.01,2025-06-01,900,,unknown', 'wallet');
    const otherUser = await save(other, 'sale,BTC,0.01,2025-06-01,900,,unknown');
    await save(user, 'sale,BTC,0.01,2026-06-01,900,,unknown', 'coinbase', 2026);
    expect((await read(user, { confirmed })).entries[0]?.status).toBe('draft');
    const previousId = await save(user, 'sale,BTC,0.01,2025-06-01,900,,unknown');
    const currentId = await save(user, 'sale,ETH,1,2025-06-01,900,,unknown');
    expect((await read(user)).entries[0]).toEqual({
      disposalId: initial.entries[0]!.disposalId,
      status: 'reported',
    });
    expect((await run(user, { confirmed })).status).toBe(422);
    const replacements = [{ previousId, currentId }];
    const corrected = await read(user, { replacements });
    expect(corrected.statementIds).toEqual([currentId]);
    const originalDigest = (row: string) =>
      createHash('sha256')
        .update('kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\n' + row)
        .digest('hex');
    expect(corrected.statementEvidence).toEqual(
      [
        {
          id: previousId,
          sha256: originalDigest('sale,BTC,0.01,2025-06-01,900,,unknown'),
          replacedBy: currentId,
        },
        {
          id: currentId,
          sha256: originalDigest('sale,ETH,1,2025-06-01,900,,unknown'),
          replacedBy: null,
        },
      ].sort((a, b) => a.id.localeCompare(b.id, 'en')),
    );
    expect(corrected.entries[0]!.reviewKey).toBeTruthy();
    expect(corrected.entries[0]!.reviewKey).not.toBe(confirmed[0]!.reviewKey);
    expect((await run(user, { replacements, confirmed })).status).toBe(422);
    expect(
      (
        await read(user, {
          replacements,
          confirmed: [{ reviewKey: corrected.entries[0]!.reviewKey }],
        })
      ).entries[0]?.columns?.box,
    ).toBe('I');
    for (const invalid of [
      [{ previousId, currentId: previousId }],
      [{ previousId, currentId: otherAccount }],
      [{ previousId: otherUser, currentId }],
      [...replacements, ...replacements],
      [...replacements, { previousId: currentId, currentId: previousId }],
    ])
      expect((await run(user, { replacements: invalid })).status).toBe(422);
    expect((await run(user, { replacements }, { brokerStatementId: previousId })).status).toBe(422);
    await save(user, 'aggregate,BTC,1,,100,,unknown');
    expect((await read(user, { replacements })).entries[0]).toMatchObject({
      status: 'needs_review',
      reason: 'statement_match',
    });
  });

  it('seals the chosen final correction even when the current statement set is identical', async () => {
    const user = await newUser();
    const [old, intermediate, first, second] = await Promise.all(
      [1, 2, 3, 4].map((amount) => save(user, `sale,ETH,1,2025-06-01,${amount},,unknown`)),
    );
    const original = [
      { previousId: old, currentId: first },
      { previousId: intermediate, currentId: first },
    ];
    const report = async (replacements: typeof original) => {
      const response = await run(user, { replacements });
      expect(response.status).toBe(200);
      return response.json();
    };
    const left = await report(original);
    const reversed = await report([...original].reverse());
    expect(verifyReport(left).provenance.reportId).toBe(verifyReport(reversed).provenance.reportId);
    const right = await report([{ previousId: old, currentId: second }, original[1]!]);
    const diff = compareReports(left, right);
    expect(diff.changedInputs).toEqual(['brokerEvidence']);
    expect(diff.changes).toEqual([
      {
        path: expect.stringMatching(
          /^\/unreportedSalesWorksheet\/statementEvidence\/\d+\/replacedBy$/,
        ),
        change: 'modified',
        before: first,
        after: second,
      },
    ]);
  });

  it('checks the entire snapshot set beyond the list endpoint page size', async () => {
    const user = await newUser();
    await importCsv(user);
    const ids: string[] = [];
    for (let i = 0; i < 51; i++)
      ids.push(await save(user, 'sale,ETH,1,2025-06-01,' + i + ',,unknown'));
    ids.push(await save(user, 'sale,BTC,0.01,2025-06-01,900,,unknown'));
    const result = await read(user);
    expect(result.statementIds).toEqual(ids.sort());
    expect(result.statementEvidence.map((row) => row.id)).toEqual(result.statementIds);
    expect(result.statementEvidence.every((row) => row.replacedBy === null)).toBe(true);
    expect(result.entries[0]?.status).toBe('reported');
  });

  it('withholds a draft when acquisition history is incomplete', async () => {
    const user = await newUser();
    await importCsv(
      user,
      CSV.split('\n')
        .filter((s) => !s.endsWith('t1'))
        .join('\n'),
    );
    expect((await read(user)).entries[0]).toMatchObject({
      status: 'needs_review',
      reason: 'engine_issue',
    });
  });
});

const requestReport = (user: string, features: Record<string, unknown> = {}) =>
  call('POST', '/v1/users/' + user + '/calculations', {
    json: { jurisdiction: 'us', taxYear: 2025, ...features },
  });

describe('specific lot identification', () => {
  it('keeps the choice in the preview, saved report and settings hash without changing the ledger', async () => {
    const user = await newUser();
    const csv = CSV.replace(
      '2025-06-01',
      '2025-05-01T10:00:00Z,trade,USD,600,BTC,0.01,,,later\n2025-06-01',
    );
    expect((await importCsv(user, csv)).status).toBe(201);
    const choice = {
      eventId: 'canonical:coinbase:t2',
      accountId: 'coinbase',
      asset: 'BTC',
      reference: 'order-77',
      lots: [{ lotId: 'canonical:coinbase:later#0', quantity: '0.01' }],
    };
    const settings = { specificIdentifications: [choice] };
    const before = CalculationSchema.parse(await (await requestReport(user)).json());
    const selected = await requestReport(user, settings);
    expect(selected.status).toBe(200);
    const report = CalculationSchema.parse(await selected.json());
    expect(report.specificIdentifications).toEqual([choice]);
    expect(report.disposals).toMatchObject([
      { lotId: choice.lots[0]!.lotId, costBasis: '600', gain: '300' },
    ]);
    expect(compareReports(before, report).changedInputs).toEqual(['settings']);
    const archiveReportId = report.provenance.reportId;
    const path = '/v1/users/' + user + '/calculations/' + archiveReportId;
    expect((await requestReport(user, { archiveReportId })).status).toBe(409);
    expect((await requestReport(user, { ...settings, archiveReportId })).status).toBe(200);
    expect(await (await call('GET', path)).json()).toEqual(report);
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
    const preview = await call('POST', path + '/preview', {
      json: { jurisdiction: 'us', taxYear: 2025, ...settings },
    });
    expect(ReportComparison.parse(await preview.json())).toMatchObject({
      after: archiveReportId,
      changedInputs: [],
      changes: [],
      lotSelections: { before: 1, after: 1, unchanged: true },
    });
    const download = path + '/preview?download=1&after=' + archiveReportId;
    const replay = await call('POST', download, {
      json: { jurisdiction: 'us', taxYear: 2025, ...settings },
    });
    expect(replay.headers.get('Content-Disposition')).toBe(
      `attachment; filename="svdt-preview-${archiveReportId}-${archiveReportId}.json"`,
    );
    expect(ReportComparison.parse(await replay.json())).toMatchObject({
      lotSelections: { before: 1, after: 1, unchanged: true },
      changes: [],
      nextOffset: null,
      totalChanges: 0,
    });
    const dropped = await call('POST', download, { json: { jurisdiction: 'us', taxYear: 2025 } });
    expect(dropped.status).toBe(409);
    expect(dropped.headers.get('Content-Disposition')).toBeNull();
    const standard = await call('POST', path + '/preview', {
      json: { jurisdiction: 'us', taxYear: 2025 },
    });
    expect(ReportComparison.parse(await standard.json())).toMatchObject({
      lotSelections: { before: 1, after: 0, unchanged: false },
      after: before.provenance.reportId,
    });
    const laterPage = await call(
      'POST',
      path + '/preview?after=' + before.provenance.reportId + '&offset=500',
      {
        json: { jurisdiction: 'us', taxYear: 2025 },
      },
    );
    expect(ReportComparison.parse(await laterPage.json())).toMatchObject({
      lotSelections: { before: 1, after: 0, unchanged: false },
      changes: [],
    });
    const edited = await requestReport(user, {
      specificIdentifications: [{ ...choice, reference: 'other' }],
    });
    expect(compareReports(report, await edited.json())).toMatchObject({
      changedInputs: ['settings'],
      lotSelections: { before: 1, after: 1, unchanged: false },
    });
    expect(compareReports(before, report)).toMatchObject({
      lotSelections: { before: 0, after: 1, unchanged: false },
    });
    expect(compareReports(before, before)).not.toHaveProperty('lotSelections');
    expect(await (await requestReport(user)).json()).toEqual(before);
  });
  it('refuses invalid identification requests before saving any report', async () => {
    const user = await newUser();
    await importCsv(user);
    const choice = {
      eventId: 'canonical:coinbase:t2',
      accountId: 'coinbase',
      asset: 'BTC',
      reference: 'order-1',
      lots: [{ lotId: 'canonical:coinbase:t1#0', quantity: '0.01' }],
    };
    for (const invalid of [
      [],
      [{ ...choice, reference: '  ' }],
      [{ ...choice, extra: 1 }],
      [{ ...choice, lots: [] }],
      [{ ...choice, lots: [{ lotId: 'x', quantity: 0.01 }] }],
    ]) {
      expect((await requestReport(user, { specificIdentifications: invalid })).status).toBe(400);
    }
    for (const changes of [
      { jurisdiction: 'jp' },
      { specificIdentifications: [choice, choice] },
      { specificIdentifications: [{ ...choice, accountId: 'other' }] },
      { specificIdentifications: [{ ...choice, lots: [{ lotId: 'missing', quantity: '0.01' }] }] },
    ]) {
      const res = await requestReport(user, {
        specificIdentifications: [choice],
        archiveReportId: '0'.repeat(64),
        ...changes,
      });
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_lot_identification' } });
    }
    expect(await (await call('GET', '/v1/users/' + user + '/calculations')).json()).toMatchObject({
      data: [],
    });
  });
});

describe('calculation provenance', () => {
  it('reproduces the golden bytes and tracks source-line changes after a reordered import', async () => {
    const golden = JSON.parse(
      await readFile(new URL('./fixtures/us-2025-calculation.json', import.meta.url), 'utf8'),
    );
    const user = await newUser();
    await importCsv(user);
    const response = await requestReport(user);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).toBe(JSON.stringify(golden));
    await importCsv(user);
    expect(await (await requestReport(user)).text()).toBe(JSON.stringify(golden));
    const [header, ...rows] = CSV.trimEnd().split('\n');
    await importCsv(user, [header, ...rows.reverse()].join('\n'));
    expect(compareReports(golden, await (await requestReport(user)).json())).toMatchObject({
      changedInputs: ['ledger'],
      changes: [],
    });
    expect(verifyReport(golden, golden.provenance.reportId).provenance.reportId).toBe(
      golden.provenance.reportId,
    );
    expect(compareReports(golden, golden)).toMatchObject({ changedInputs: [], changes: [] });
  });

  it('distinguishes historical input changes from changed monetary results', async () => {
    const user = await newUser();
    await importCsv(user);
    const before = await (await requestReport(user)).json();
    const elected = await (await requestReport(user, { methods: { default: 'FIFO' } })).json();
    expect(compareReports(before, elected)).toMatchObject({
      changedInputs: ['settings'],
      changes: [],
    });
    await importCsv(user, CSV.replace('USD,900,,,t2', 'USD,1000,,,t2'));
    const corrected = await (await requestReport(user)).json();
    const diff = compareReports(before, corrected);
    expect(diff.changedInputs).toEqual(['ledger']);
    expect(diff.changes).toContainEqual({
      path: '/summary/shortTerm/gain',
      change: 'modified',
      before: '397.5',
      after: '497.5',
    });
    await call('POST', '/v1/users/' + user + '/overrides', {
      json: {
        eventId: 'canonical:coinbase:t3',
        action: { type: 'classify_withdrawal', as: 'own_wallet' },
      },
    });
    const adjusted = await (await requestReport(user)).json();
    expect(compareReports(corrected, adjusted).changedInputs).toEqual(['overrides']);
    const jp = await (await requestReport(user, { jurisdiction: 'jp' })).json();
    expect(verifyReport(jp).provenance.reportId).not.toBe(
      verifyReport(adjusted).provenance.reportId,
    );
  });

  it('retains worksheet evidence even if a snapshot does not match a disposal', async () => {
    const user = await newUser();
    await importCsv(user);
    const before = await (await requestReport(user)).json();
    const opts = { unreportedSales: { accountName: 'coinbase' } };
    const review = await (await requestReport(user, opts)).json();
    const added = await call(
      'POST',
      '/v1/users/' + user + '/broker-statements?account=coinbase&taxYear=2025',
      {
        body: 'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\nsale,ETH,1,2025-03-08,8,,unknown',
      },
    );
    expect(added.status).toBe(201);
    const withStatement = await (await requestReport(user, opts)).json();
    expect(compareReports(review, withStatement).changedInputs).toEqual(['brokerEvidence']);
    expect(verifyReport(await (await requestReport(user)).json()).provenance.reportId).toBe(
      verifyReport(before).provenance.reportId,
    );
    const { id } = (await added.json()) as { id: string };
    const selected = await (await requestReport(user, { brokerStatementId: id })).json();
    expect(compareReports(before, selected).changedInputs).toEqual(['brokerEvidence']);
  });

  it('detects damaged reports and supports an independently retained report ID', async () => {
    const original = JSON.parse(
      await readFile(new URL('./fixtures/us-2025-calculation.json', import.meta.url), 'utf8'),
    );
    expect(verifyReport(Object.fromEntries(Object.entries(original).reverse())).provenance).toEqual(
      original.provenance,
    );
    expect(() => verifyReport(original, '0'.repeat(64))).toThrow(/expected ID/);
    const modified = structuredClone(original);
    modified.disposals[0].gain = '0';
    expect(() => compareReports(original, modified)).toThrow(/output hash/);
    const altered = structuredClone(original);
    altered.provenance.inputs.ledger = 'f'.repeat(64);
    expect(() => verifyReport(altered)).toThrow(/report ID/);
    expect(() => verifyReport({ summary: original.summary })).toThrow(
      /unsupported calculation provenance/,
    );
  });
});

describe('saved price snapshots', () => {
  const usd = {
    asset: 'ETH',
    currency: 'USD',
    timestamp: '2025-04-01T10:00:00Z',
    source: 'demo',
    unitPrice: '3000.25',
  };
  const jpy = { ...usd, currency: 'JPY', unitPrice: '400000' };
  const save = (user: string, quotes: unknown[], key = keyA) =>
    call('POST', '/v1/users/' + user + '/price-snapshots', { key, json: { quotes } });
  const read = (user: string, id: string, key = keyA) =>
    call('GET', '/v1/users/' + user + '/price-snapshots/' + id, { key });
  const run = (user: string, priceSnapshotId?: string, jurisdiction = 'us', key = keyA) =>
    call('POST', '/v1/users/' + user + '/calculations', {
      key,
      json: { jurisdiction, taxYear: 2025, priceSnapshotId },
    });

  const readMeta = async (response: Response) => PriceSnapshotMeta.parse(await response.json());

  it('retains expense valuation evidence through the calculation response and verified archive', async () => {
    const user = await newUser();
    await importCsv(
      user,
      'timestamp,type,id,sent_asset,sent_quantity,to_account,fee_asset,fee_quantity\n2025-04-01T10:00:00Z,transfer,move,BTC,1,cold,ETH,0.002\n',
      'wallet',
    );
    const missing = CalculationSchema.parse(await (await run(user, undefined, 'jp')).json());
    expect(missing.expenses).toMatchObject([
      { value: '0', valueSource: { kind: 'missing_price' } },
    ]);
    const snapshot = await readMeta(await save(user, [jpy]));
    const report = await (await run(user, snapshot.id, 'jp')).json();
    const { provenance } = verifyReport(report);
    expect(CalculationSchema.parse(report).expenses).toMatchObject([
      {
        value: '800',
        valueSource: {
          kind: 'price_quote',
          asset: 'ETH',
          quote: { ...jpy, timestamp: '2025-04-01T10:00:00.000Z' },
        },
      },
    ]);
    const saved = await requestReport(user, {
      jurisdiction: 'jp',
      priceSnapshotId: snapshot.id,
      archiveReportId: provenance.reportId,
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(report);
    const archived = await call(
      'GET',
      '/v1/users/' + user + '/calculations/' + provenance.reportId + '?verify=1',
    );
    expect(archived.status).toBe(200);
    expect(await archived.text()).toBe(JSON.stringify(report));
  });

  it('pages saved quote metadata within the authenticated owner', async () => {
    const owner = await newUser();
    const ids: string[] = [];
    for (let i = 0; i < 51; i++)
      ids.push((await readMeta(await save(owner, [{ ...usd, source: 'desk-' + i }, jpy]))).id);
    await save(await newUser(), [usd]);
    const path = '/v1/users/' + owner + '/price-snapshots';
    const first = await call('GET', path);
    expect(first.headers.get('Cache-Control')).toContain('no-store');
    ids.sort();
    expect(await first.json()).toEqual({
      data: ids.slice(0, 50).map((id) => ({ id, quoteCount: 2 })),
      nextCursor: ids[49],
    });
    expect(await (await call('GET', path + '?cursor=' + ids[49])).json()).toEqual({
      data: [{ id: ids[50], quoteCount: 2 }],
      nextCursor: null,
    });
    expect((await call('GET', path + '?cursor=invalid')).status).toBe(400);
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
  });
  it('replays original USD and JPY valuations after a correction with a distinct fingerprint', async () => {
    const user = await newUser();
    const imported = await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,income_type,id\n2025-04-02T10:00:00Z,income,ETH,0.1,staking,reward\n',
    );
    expect(imported.status).toBe(201);
    const created = await save(user, [usd, jpy]);
    expect(created.status).toBe(201);
    const metadata = await readMeta(created);
    const retry = await save(user, [
      jpy,
      { ...usd, source: ' demo ', timestamp: '2025-04-01T19:00:00+09:00', unitPrice: '03000.2500' },
      usd,
    ]);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual(metadata);
    const saved = await read(user, metadata.id);
    expect(saved.headers.get('Cache-Control')).toContain('no-store');
    expect(await saved.json()).toMatchObject({
      ...metadata,
      quoteCount: 2,
      quotes: [
        { ...jpy, timestamp: '2025-04-01T10:00:00.000Z' },
        { ...usd, timestamp: '2025-04-01T10:00:00.000Z' },
      ],
    });
    const original = await (await run(user, metadata.id)).json();
    expect(original).toMatchObject({
      income: [
        {
          valueSource: {
            kind: 'price_quote',
            asset: 'ETH',
            quote: { ...usd, timestamp: '2025-04-01T10:00:00.000Z' },
          },
        },
      ],
      summary: { ordinaryIncome: '300.025' },
    });
    expect(verifyReport(original).provenance.inputs.prices).toBe(metadata.id);
    const jp = await (await run(user, metadata.id, 'jp')).json();
    expect(jp).toMatchObject({ income: [{ value: '40000' }] });
    const noQuotes = await (await run(user)).json();
    expect(noQuotes).toMatchObject({
      income: [{ valueSource: { kind: 'missing_price' } }],
      summary: { ordinaryIncome: '0' },
    });
    const { id: changedId } = await readMeta(
      await save(user, [{ ...usd, unitPrice: '4200' }, jpy]),
    );
    const revised = await (await run(user, changedId)).json();
    expect(revised).toMatchObject({ summary: { ordinaryIncome: '420' } });
    expect(compareReports(original, revised).changedInputs).toEqual(['prices']);
    expect(await (await run(user, metadata.id)).text()).toBe(JSON.stringify(original));
  });

  it('rejects ambiguous and malformed snapshots and honors the price freshness window', async () => {
    const user = await newUser();
    await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,income_type,id\n2025-04-02T10:00:00Z,income,ETH,1,staking,reward\n',
    );
    expect((await save(user, [usd, { ...usd, unitPrice: '1' }])).status).toBe(422);
    for (const changes of [
      { unitPrice: 123 },
      { unitPrice: '-1' },
      { currency: 'usd' },
      { source: ' ' },
      { source: 'a\u0000b' },
      { timestamp: '2025-03-04' },
      { timestamp: '2025-03-04T00:00:00.0001Z' },
    ])
      expect((await save(user, [{ ...usd, ...changes }])).status).toBe(400);
    expect((await save(user, [])).status).toBe(400);
    expect((await save(user, [{ ...usd, source: 'x'.repeat(4 * 1024 * 1024) }])).status).toBe(413);
    const staleAndFuture = await readMeta(
      await save(user, [
        { ...usd, timestamp: '2025-04-01T09:59:59.999Z' },
        { ...usd, timestamp: '2025-04-02T10:00:00.001Z' },
      ]),
    );
    const report = await (await run(user, staleAndFuture.id)).json();
    expect(report).toMatchObject({ summary: { ordinaryIncome: '0' } });
    expect(report).toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ kind: 'missing_price' })]),
    });
  });

  it('makes concurrent retries converge on one snapshot', async () => {
    const user = await newUser();
    const results = await Promise.all([save(user, [usd]), save(user, [usd])]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const [a, b] = await Promise.all(results.map((r) => r.json()));
    expect(a).toEqual(b);
  });

  it('scopes create, retrieval and calculation lookup to the owner, and purges the snapshot', async () => {
    const user = await newUser(),
      otherUser = await newUser(),
      otherTenant = await newUser(keyB);
    const { id } = await readMeta(await save(user, [usd]));
    for (const [subject, key] of [
      [otherUser, keyA],
      [user, keyB],
      [otherTenant, keyB],
    ] as const) {
      expect((await read(subject, id, key)).status).toBe(404);
      expect((await run(subject, id, 'us', key)).status).toBe(404);
    }
    expect((await save(user, [usd], keyB)).status).toBe(404);
    expect((await save(otherTenant, [usd], keyB)).status).toBe(201);
    expect((await call('DELETE', '/v1/users/' + user)).status).toBe(204);
    expect((await read(user, id)).status).toBe(404);
    expect((await read(otherTenant, id, keyB)).status).toBe(200);
  });
});

describe('opening balance declarations', () => {
  const lot = { acquiredAt: '2023-01-01T12:00:00Z', quantity: '2', costBasis: '150' };
  const position = {
    accountId: 'coinbase',
    asset: 'ETH',
    asOf: '2025-01-01T12:00:00Z',
    lots: [lot],
  };
  const save = (user: string, positions: unknown[], currency = 'USD', key = keyA) =>
    call('POST', '/v1/users/' + user + '/opening-balances', { key, json: { currency, positions } });
  const read = (user: string, id: string, key = keyA) =>
    call('GET', '/v1/users/' + user + '/opening-balances/' + id, { key });
  const run = (user: string, id?: string, jurisdiction = 'us') =>
    call('POST', '/v1/users/' + user + '/calculations', {
      json: { jurisdiction, taxYear: 2025, openingBalanceId: id },
    });
  const idFrom = async (r: Response) => OpeningBalanceMeta.parse(await r.json()).id;

  it('pages only the owner’s saved declarations and returns metadata without lots', async () => {
    const owner = await newUser();
    const other = await newUser();
    const ids = [];
    for (let i = 0; i < 51; i++)
      ids.push(await idFrom(await save(owner, [{ ...position, accountId: 'wallet-' + i }])));
    await save(other, [{ ...position, accountId: 'other' }]);
    const path = '/v1/users/' + owner + '/opening-balances';
    const response = await call('GET', path);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    const payload = await response.json();
    const first = OpeningBalancePage.parse(payload);
    expect(payload).toEqual(first);
    expect(first.data).toEqual(
      ids
        .sort()
        .slice(0, 50)
        .map((id) => ({ id, currency: 'USD', positionCount: 1 })),
    );
    expect(first.nextCursor).toBe(ids[49]);
    const last = await (await call('GET', path + '?cursor=' + first.nextCursor)).json();
    expect(last).toEqual({
      data: [{ id: ids[50], currency: 'USD', positionCount: 1 }],
      nextCursor: null,
    });
    expect((await call('GET', path + '?cursor=bad')).status).toBe(400);
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
  });
  it('applies declared US basis before a sale, preserves acquisition date and replays a correction independently', async () => {
    const user = await newUser();
    const sale =
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id\n2025-01-01T12:00:00Z,trade,ETH,1,USD,100,sale\n';
    expect((await importCsv(user, sale)).status).toBe(201);
    const base = await (await run(user)).json();
    expect(base).toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ kind: 'negative_balance' })]),
    });
    const created = await save(user, [position]);
    expect(created.status).toBe(201);
    const id = await idFrom(created);
    const original = await (await run(user, id)).json();
    expect(original).toMatchObject({
      disposals: [{ costBasis: '75', gain: '25', term: 'long' }],
      issues: [],
      provenance: { inputs: { openingPositions: id } },
    });
    const correction = await idFrom(
      await save(user, [{ ...position, lots: [{ ...lot, costBasis: '160' }] }]),
    );
    const revised = await (await run(user, correction)).json();
    expect(revised).toMatchObject({ disposals: [{ gain: '20' }] });
    expect(compareReports(original, revised).changedInputs).toEqual(['openingPositions']);
    expect(await (await run(user, id)).text()).toBe(JSON.stringify(original));
    expect(await (await run(user)).json()).toEqual(base);
    expect((await run(user, id, 'jp')).status).toBe(422);
    const yen = await idFrom(await save(user, [position], 'JPY'));
    expect(yen).not.toBe(id);
    const jp = await (await run(user, yen, 'jp')).json();
    expect(jp).toMatchObject({ reportingCurrency: 'JPY', disposals: [{ costBasis: '75' }] });
  });

  it('canonicalizes positions and equivalent amounts but preserves the submitted lot order', async () => {
    const user = await newUser();
    const other = { ...position, accountId: 'another' };
    const first = await idFrom(await save(user, [position, other]));
    const retry = await save(user, [
      other,
      {
        ...position,
        asOf: '2025-01-01T21:00:00+09:00',
        lots: [{ ...lot, quantity: '02.000', costBasis: '0150.00' }],
      },
    ]);
    expect(retry.status).toBe(200);
    expect(await idFrom(retry)).toBe(first);
    const saved = await read(user, first);
    expect(saved.headers.get('Cache-Control')).toContain('no-store');
    expect(await saved.json()).toMatchObject({
      id: first,
      positionCount: 2,
      currency: 'USD',
      positions: [
        { accountId: 'another' },
        { accountId: 'coinbase', lots: [{ costBasis: '150', quantity: '2' }] },
      ],
    });
    const lots = [lot, { ...lot, costBasis: '220' }];
    const a = await idFrom(await save(user, [{ ...position, lots }]));
    const b = await idFrom(await save(user, [{ ...position, lots: [...lots].reverse() }]));
    expect(b).not.toBe(a);
  });

  it('rejects duplicate account positions, impossible dates, invalid quantities, and allocation records', async () => {
    const user = await newUser();
    expect((await save(user, [position, position])).status).toBe(422);
    expect(
      (await save(user, [{ ...position, lots: [{ ...lot, acquiredAt: '2026-01-01T00:00:00Z' }] }]))
        .status,
    ).toBe(422);
    for (const change of [
      { quantity: '0.000' },
      { quantity: '-1' },
      { costBasis: -1 },
      { costBasis: '-1' },
      { acquiredAt: '2023-01-01' },
    ])
      expect((await save(user, [{ ...position, lots: [{ ...lot, ...change }] }])).status).toBe(400);
    expect((await save(user, [{ ...position, reason: 'us_safe_harbor_2024_28' }])).status).toBe(
      400,
    );
    expect((await save(user, [position], 'EUR')).status).toBe(400);
  });

  it('scopes declaration lookup and calculation use to the owner and erases the record on purge', async () => {
    const user = await newUser(),
      other = await newUser();
    const id = await idFrom(await save(user, [position]));
    expect((await read(other, id)).status).toBe(404);
    expect((await run(other, id)).status).toBe(404);
    expect((await read(user, id, keyB)).status).toBe(404);
    expect((await save(user, [position], 'USD', keyB)).status).toBe(404);
    expect((await call('DELETE', '/v1/users/' + user)).status).toBe(204);
    expect((await read(user, id)).status).toBe(404);
  });

  it('still verifies the previously exported engine 0.4.0 golden report', async () => {
    const old = JSON.parse(
      await readFile(
        new URL('./fixtures/us-2025-calculation-v0.4.0.json', import.meta.url),
        'utf8',
      ),
    );
    expect(
      verifyReport(old, '823625f52aacb2a81a44700ed61c93367cb58df9e779d4f961572e196508335a').payload
        .engineVersion,
    ).toBe('0.4.0');
  });
});

describe('saved archive verification', () => {
  const path = (user: string) => '/v1/users/' + user + '/archive-verification';
  async function read(user: string) {
    const res = await call('GET', path(user));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('content-disposition')).toContain('svdt-archives.json');
    return ArchiveVerification.parse(await res.json());
  }
  async function seed(user: string) {
    const root = '/v1/users/' + user;
    const { importId } = ImportSchema.parse(await (await importCsv(user)).json());
    const price = {
      asset: 'ETH',
      currency: 'USD',
      timestamp: '2025-04-01T10:00:00Z',
      source: 'demo',
      unitPrice: '112.45',
    };
    const lot = { acquiredAt: '2023-03-01T12:00:00Z', quantity: '0.002', costBasis: '150' };
    const opening = {
      accountId: 'coinbase',
      asset: 'ETH',
      asOf: '2025-01-01T00:00:00Z',
      lots: [lot],
    };
    expect(
      (await call('POST', root + '/price-snapshots', { json: { quotes: [price] } })).status,
    ).toBe(201);
    expect(
      (
        await call('POST', root + '/opening-balances', {
          json: { currency: 'USD', positions: [opening] },
        })
      ).status,
    ).toBe(201);
    const json = { jurisdiction: 'us', taxYear: 2025 };
    const { provenance } = verifyReport(
      await (await call('POST', root + '/calculations', { json })).json(),
    );
    expect(
      (
        await call('POST', root + '/calculations', {
          json: { ...json, archiveReportId: provenance.reportId },
        })
      ).status,
    ).toBe(200);
    return { importId, price, reportId: provenance.reportId };
  }
  it('covers all pages, original report bytes, legacy links and user isolation', async () => {
    const user = await newUser();
    const empty = await read(user);
    expect(() => compareArchiveSummaries(empty, empty)).toThrow(/at least one saved/);
    const { price, reportId, importId } = await seed(user);
    const original = await read(user);
    expect(original).toMatchObject({
      priceSnapshots: { count: 1 },
      openingBalances: { count: 1 },
      calculations: { count: 1 },
    });
    for (const value of [reportId, importId, user, 'coinbase', '112.45', 'ETH'])
      expect(JSON.stringify(original)).not.toContain(value);
    const other = await newUser();
    await seed(other);
    expect(compareArchiveSummaries(original, await read(user.toUpperCase())).match).toBe(true);
    expect(compareArchiveSummaries(original, await read(other)).match).toBe(false);
    for (let n = 0; n < 17; n++) {
      expect(
        (
          await call('POST', '/v1/users/' + user + '/price-snapshots', {
            json: { quotes: [{ ...price, unitPrice: String(100 + n) }] },
          })
        ).status,
      ).toBe(201);
    }
    const expanded = await read(user);
    expect(compareArchiveSummaries(original, expanded)).toMatchObject({
      match: false,
      priceSnapshots: { before: 1, after: 18, match: false },
      openingBalances: { match: true },
      calculations: { match: true },
    });
    await database.exec(
      `UPDATE svdt.saved_calculations SET report_json=report_json||' ' WHERE user_id='${user}'`,
    );
    const reserialized = await read(user);
    expect(compareArchiveSummaries(expanded, reserialized).calculations.match).toBe(false);
    await database.exec(
      `UPDATE svdt.saved_calculations SET source_refs=NULL WHERE user_id='${user}'`,
    );
    expect(compareArchiveSummaries(reserialized, await read(user)).calculations.match).toBe(false);
    expect((await call('GET', path(user), { key: null })).status).toBe(401);
    expect((await call('GET', path(user), { key: keyB })).status).toBe(404);
    expect((await call('GET', path('bad'))).status).toBe(400);
    await call('DELETE', '/v1/users/' + user);
    expect((await call('GET', path(user))).status).toBe(404);
  });
  it.each([
    ['prices', "price_snapshots SET quotes=replace(quotes::text,'112.45','112.46')::jsonb"],
    ['opening currency', "opening_balances SET currency='JPY'"],
    ['invalid JSON', "saved_calculations SET report_json='sensitive fixture'"],
    [
      'changed output',
      "saved_calculations SET report_json=replace(report_json, 'coinbase', 'changed')",
    ],
    ['year', 'saved_calculations SET tax_year=2024'],
    ['jurisdiction', "saved_calculations SET jurisdiction='jp'"],
  ])('withholds partial results for corrupt %s', async (_, change) => {
    const user = await newUser();
    await seed(user);
    await database.exec(`UPDATE svdt.${change} WHERE user_id='${user}'`);
    const response = await call('GET', path(user));
    expect(response.status).toBe(409);
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(await response.json()).toEqual({
      error: { code: 'archive_integrity', message: 'Saved archive failed verification.' },
    });
  });
  it('does not accept another user’s import as a saved source reference', async () => {
    const user = await newUser();
    const here = await seed(user);
    const other = await newUser();
    const there = await seed(other);
    await database.exec(
      `UPDATE svdt.saved_calculations SET source_refs=replace(source_refs::text,'${here.importId}','${there.importId}')::jsonb WHERE user_id='${user}'`,
    );
    expect((await call('GET', path(user))).status).toBe(409);
    expect((await read(other)).calculations.count).toBe(1);
  });
});

describe('original upload verification', () => {
  const path = (user: string) => '/v1/users/' + user + '/upload-verification';
  const statement =
    'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage\r\nsale,BTC,0.125,2025-02-02,125.10,,noncovered';
  const upload = (user: string, body = statement) =>
    call('POST', '/v1/users/' + user + '/broker-statements?account=private&taxYear=2025', { body });
  async function read(user: string) {
    const response = await call('GET', path(user));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toContain('svdt-uploads.json');
    return UploadVerification.parse(await response.json());
  }

  it('verifies shared exchange files and all broker versions independently without disclosing metadata', async () => {
    const user = await newUser();
    const other = await newUser();
    const empty = await read(user);
    expect(empty).toMatchObject({ imports: { count: 0 }, brokerStatements: { count: 0 } });
    expect(await read(other)).not.toEqual(empty);
    const receipt = ImportSchema.parse(await (await importCsv(user)).json());
    const one = await read(user);
    expect(one.imports.count).toBe(1);
    expect(one.brokerStatements).toEqual(empty.brokerStatements);
    await importCsv(other);
    expect(await read(user)).toEqual(one);
    await importCsv(user);
    const twice = await read(user);
    expect(twice.imports.count).toBe(2);
    expect(twice.imports.sha256).not.toBe(one.imports.sha256);
    expect((await upload(user)).status).toBe(201);
    const initial = await read(user);
    expect((await upload(user)).status).toBe(200);
    expect(await read(user)).toEqual(initial);
    expect((await upload(user, statement.replace('125.10', '125.12'))).status).toBe(201);
    const current = await read(user);
    expect(current.imports).toEqual(twice.imports);
    expect(current.brokerStatements.count).toBe(2);
    expect(current.brokerStatements.sha256).not.toBe(initial.brokerStatements.sha256);
    expect(compareUploadSummaries(current, await read(user.toUpperCase()))).toEqual({
      match: true,
      imports: { before: 2, after: 2, match: true },
      brokerStatements: { before: 2, after: 2, match: true },
    });
    expect(compareUploadSummaries(initial, current)).toEqual({
      match: false,
      imports: { before: 2, after: 2, match: true },
      brokerStatements: { before: 1, after: 2, match: false },
    });
    for (const value of [
      user,
      receipt.sha256,
      receipt.importId,
      'coinbase',
      'history.csv',
      'private',
      'BTC',
    ])
      expect(JSON.stringify(current)).not.toContain(value);
    expect((await call('GET', path(user), { key: null })).status).toBe(401);
    expect((await call('GET', path(user), { key: keyB })).status).toBe(404);
    expect((await call('GET', path('bad'))).status).toBe(400);
    await call('DELETE', '/v1/users/' + user);
    expect((await call('GET', path(user))).status).toBe(404);
    expect((await read(other)).imports.count).toBe(1);
  });

  it('detects reassigned source metadata even when upload counts and original bytes stay constant', async () => {
    const user = await newUser();
    expect((await importCsv(user)).status).toBe(201);
    expect((await upload(user)).status).toBe(201);
    const before = await read(user);
    await database.exec(`UPDATE svdt.imports SET filename='renamed.csv' WHERE user_id='${user}'`);
    const renamed = await read(user);
    expect(compareUploadSummaries(before, renamed)).toMatchObject({
      match: false,
      imports: { before: 1, after: 1, match: false },
      brokerStatements: { match: true },
    });
    await database.exec(`UPDATE svdt.broker_statements SET tax_year=2024 WHERE user_id='${user}'`);
    expect(compareUploadSummaries(renamed, await read(user))).toMatchObject({
      match: false,
      imports: { match: true },
      brokerStatements: { before: 1, after: 1, match: false },
    });
  });

  it.each(['bytes', 'size', 'statement'])(
    'rejects corrupted %s without returning a partial summary',
    async (kind) => {
      const user = await newUser();
      const other = await newUser();
      const source = CSV.replace('t1', 'private-' + kind);
      const receipt = ImportSchema.parse(await (await importCsv(user, source)).json());
      expect((await upload(user)).status).toBe(201);
      expect((await upload(other)).status).toBe(201);
      const unaffected = await read(other);
      const original = await read(user);
      expect(original.imports.count).toBe(1);
      // Tamper only with in-memory fixture bytes, leaving the recorded digest unchanged.
      if (kind === 'statement') {
        await database.exec(
          `UPDATE svdt.broker_statements SET content = set_byte(content,0,0) WHERE user_id='${user}'`,
        );
      } else {
        const change =
          kind === 'bytes' ? 'content = set_byte(content,0,0)' : 'size_bytes = size_bytes + 1';
        await database.exec(`UPDATE svdt.raw_blobs SET ${change} WHERE sha256='${receipt.sha256}'`);
      }
      const response = await call('GET', path(user));
      expect(response.status).toBe(409);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('content-disposition')).toBeNull();
      expect(await response.json()).toEqual({
        error: {
          code: 'upload_integrity',
          message: 'An original upload is missing or inconsistent.',
        },
      });
      expect(await read(other)).toEqual(unaffected);
    },
  );
});

describe('open ledger export', () => {
  it('publishes the same portable JSON Schema that describes the API download', async () => {
    const asset = new URL('../../web/public/schemas/ledger-export-v1.schema.json', import.meta.url);
    expect(JSON.parse(await readFile(asset, 'utf8'))).toEqual(
      z.toJSONSchema(LedgerExport, { reused: 'ref' }),
    );
    const spec = await (await call('GET', '/v1/openapi.json', { key: null })).json();
    expect(spec).toMatchObject({
      paths: {
        '/v1/users/{userId}/ledger-export': {
          get: {
            responses: {
              200: {
                content: { 'application/json': expect.any(Object), 'text/csv': expect.any(Object) },
              },
            },
          },
        },
      },
    });
  });

  it('downloads the complete filtered selection without unrelated imports or corrections', async () => {
    const user = await newUser();
    const root = `/v1/users/${user}/ledger-export/selection`;
    const header = 'timestamp,type,received_asset,received_quantity,id';
    const entries = Array.from(
      { length: 105 },
      (_, i) => `2025-01-01T12:00:00Z,deposit,BTC,0.000000000000000001,d${i}`,
    );
    expect((await importCsv(user, [header, ...entries].join('\n'), 'selected')).status).toBe(201);
    expect((await importCsv(user, CSV, 'selected')).status).toBe(201);
    expect((await importCsv(user, [header, entries[0]].join('\n'), 'other')).status).toBe(201);
    const query = '?account=selected&kind=external_deposit';
    const response = await call('GET', root + query);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('transactions-selection.json');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const data = (await response.json()) as {
      format: string;
      filters: object;
      events: { id: string; importId: string }[];
    };
    expect(Object.keys(data).sort()).toEqual(['events', 'filters', 'format']);
    expect(data.format).toBe('svdt-transaction-selection-v1');
    expect(data.filters).toEqual({ account: 'selected', kind: 'external_deposit' });
    const ids = entries.map((_, i) => `canonical:selected:d${i}`).sort();
    expect(data.events.map((row) => row.id)).toEqual(ids);
    expect(data.events.every((row) => !!row.importId)).toBe(true);
    const csv = await call('GET', root + query + '&format=csv');
    expect(csv.headers.get('content-disposition')).toContain('transactions-selection.csv');
    const table = parseCsvRecords(await csv.text());
    const idColumn = table[0]!.fields.indexOf('id');
    expect(table.slice(1).map((row) => row.fields[idColumn])).toEqual(ids);
    for (const [q, count] of [
      ['?kind=external_deposit', 106],
      ['?account=selected', 108],
      ['?account=missing', 0],
    ] as const) {
      const body = (await (await call('GET', root + q)).json()) as { events: unknown[] };
      expect(body.events).toHaveLength(count);
    }
    const emptyCsv = await call('GET', root + '?account=missing&format=csv');
    expect(parseCsvRecords(await emptyCsv.text())).toHaveLength(1);
    expect((await call('GET', root.replace('/selection', '') + query)).status).toBe(400);
    for (const q of ['', '?kind=unknown', '?account=', '?format=csv'])
      expect((await call('GET', root + q)).status).toBe(400);
    expect((await call('GET', root + query, { key: keyB })).status).toBe(404);
  });

  it('exports all pages and years with source links and ordered corrections', async () => {
    const user = await newUser();
    const prefix = '/v1/users/' + user;
    const rows = Array.from(
      { length: 1001 },
      (_, i) => '2024-01-01T12:00:00Z,deposit,BTC,0.000000000000000001,lot-' + i,
    );
    const first = await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,id\n' + rows.join('\n'),
      'history',
    );
    expect(first.status).toBe(201);
    const firstImport = ImportSchema.parse(await first.json()).importId;
    const last = await importCsv(user);
    expect(last.status).toBe(201);
    const lastImport = ImportSchema.parse(await last.json()).importId;
    for (const note of ['first', 'second']) {
      const response = await call('POST', prefix + '/overrides', {
        json: {
          eventId: 'canonical:coinbase:t3',
          action: { type: 'classify_withdrawal', as: 'own_wallet' },
          note,
        },
      });
      expect(response.status).toBe(201);
    }
    const response = await call('GET', prefix + '/ledger-export');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('content-disposition')).toContain('svdt-ledger.json');
    const raw = await response.json();
    expect(raw).not.toHaveProperty('imports.0.upserted');
    expect(raw).not.toHaveProperty('imports.0.writeDetails');
    expect(raw).not.toHaveProperty('imports.0.hasConflictReport');
    const archive = LedgerExport.parse(raw);
    expect(raw).toEqual(archive);
    expect(archive.events).toHaveLength(1004);
    const secondExport = await (await call('GET', prefix + '/ledger-export')).json();
    expect(compareLedgerExports(raw, secondExport)).toMatchObject({
      match: true,
      events: { before: 1004, after: 1004 },
      imports: { before: 2 },
      overrides: { before: 2 },
    });
    expect(archive.events[0]).toMatchObject({
      accountName: 'history',
      importId: firstImport,
      event: {
        kind: 'external_deposit',
        sourceRef: 'line 2',
        received: { quantity: '0.000000000000000001' },
      },
    });
    expect(archive.events.at(-1)).toMatchObject({
      accountName: 'coinbase',
      importId: lastImport,
      id: 'canonical:coinbase:t3',
    });
    expect(archive.imports.map((i) => i.id)).toEqual([lastImport, firstImport]);
    expect(archive.overrides.map((o) => o.note)).toEqual(['first', 'second']);
    const csv = await call('GET', prefix + '/ledger-export?format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.headers.get('content-disposition')).toContain('svdt-ledger.csv');
    expect(parseCsvRecords(await csv.text())).toHaveLength(1005);
  });

  it('handles empty ledgers, enforces ownership and keeps stable IDs on re-import', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/ledger-export';
    expect(await (await call('GET', path)).json()).toEqual({
      format: 'svdt-ledger-v1',
      events: [],
      imports: [],
      overrides: [],
    });
    expect((await call('GET', path + '?format=pdf')).status).toBe(400);
    for (const format of ['json', 'csv']) {
      expect((await call('GET', path + '?format=' + format, { key: null })).status).toBe(401);
      expect((await call('GET', path + '?format=' + format, { key: keyB })).status).toBe(404);
    }
    await importCsv(user);
    const before = LedgerExport.parse(await (await call('GET', path)).json());
    const text = await (await call('GET', path + '?format=csv')).text();
    expect(
      ImportSchema.parse(await (await importCsv(user, text, 'another')).json()).conflicts,
    ).toHaveLength(3);
    expect(ImportSchema.parse(await (await importCsv(user, text)).json()).upserted).toBe(3);
    const after = LedgerExport.parse(await (await call('GET', path)).json());
    expect(after.events.map((r) => r.event)).toEqual(before.events.map((r) => r.event));
    expect(compareLedgerExports(before, after)).toMatchObject({
      match: false,
      events: { changed: 3 },
      imports: { added: 2 },
    });
    expect((await call('DELETE', '/v1/users/' + user)).status).toBe(204);
    expect((await call('GET', path)).status).toBe(404);
  });
});

describe('saved calculation history', () => {
  it('pins both CSV sources of an in-year corrected transfer without financial rows', async () => {
    const user = await newUser();
    const root = '/v1/users/' + user;
    const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
    await importCsv(user, header + '\n2025-02-01T10:00:00Z,withdrawal,USD,50,,,send', 'sender');
    const upload = (qty: string) =>
      importCsv(
        user,
        header +
          `\n2025-02-01T10:05:00Z,deposit,,,USD,${qty},receive\n2025-03-01T10:05:00Z,deposit,,,USD,12,unrelated`,
        'vault',
      );
    await upload('50');
    await importCsv(user, header + '\n2024-01-01T12:00:00Z,deposit,,,USD,22,prior', 'other');
    await call('POST', root + '/overrides', {
      json: {
        eventId: 'canonical:other:prior',
        action: { type: 'set_cost_basis', costBasis: '22' },
      },
    });
    const send = 'canonical:sender:send';
    const receive = 'canonical:vault:receive';
    const transfer = `transfer:${send}>${receive}`;
    await call('POST', root + '/overrides', {
      json: { eventId: transfer, action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '1' } },
    });
    const path = root + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const calculation = (await (await call('POST', path, { json: settings })).json()) as {
      provenance: { reportId: string };
      correctionSourceEventIds?: string[];
      lots: unknown[];
    };
    expect(calculation.lots).toEqual([]);
    expect(calculation.correctionSourceEventIds).toEqual([send, receive]);
    const reportId = calculation.provenance.reportId;
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    await upload('30');
    const source = (id: string) =>
      call('GET', path + '/' + reportId + '/sources?eventId=' + encodeURIComponent(id));
    for (const id of [send, receive]) {
      const response = await source(id);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        eventId: id,
        sourceRows: { rows: [{ line: 2, fields: expect.arrayContaining(['50']) }] },
      });
    }
    expect((await source('canonical:vault:unrelated')).status).toBe(404);
    expect((await source('canonical:other:prior')).status).toBe(404);
  });

  it('retains a spend across a later wallet import and only restores matching after undo', async () => {
    const user = await newUser();
    const root = '/v1/users/' + user;
    const w = 'canonical:desk:w';
    const pair = 'transfer:' + w + '>canonical:safe:d';
    await importCsv(
      user,
      [
        'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id',
        '2025-01-01T00:00:00Z,trade,USD,100,BTC,1,b',
        '2025-03-01T10:00:00Z,withdrawal,BTC,1,,,w',
      ].join('\n'),
      'desk',
    );
    const correct = (eventId: string, action: unknown) =>
      call('POST', root + '/overrides', { json: { eventId, action } });
    const spent = OverrideSchema.parse(
      await (
        await correct(w, {
          type: 'classify_withdrawal',
          as: 'spent',
          proceeds: '180',
          currency: 'USD',
        })
      ).json(),
    );
    const report = async (jurisdiction = 'us') =>
      CalculationSchema.parse(
        await (
          await call('POST', root + '/calculations', { json: { jurisdiction, taxYear: 2025 } })
        ).json(),
      );
    const before = await report();
    expect(before.disposals).toContainEqual(expect.objectContaining({ kind: 'spend', gain: '80' }));
    await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,id\n2025-03-01T11:00:00Z,deposit,BTC,0.99,d',
      'safe',
    );
    const after = await report();
    expect(after.transferMatches).toEqual([]);
    expect(after.disposals).toEqual(before.disposals);
    expect(after.overrides).toMatchObject([{ overrideId: spent.id, status: 'applied' }]);
    expect(after.correctionHistory).toEqual(before.correctionHistory);
    expect(after.correctionHistory).toMatchObject([
      { id: spent.id, eventId: w, action: spent.action },
    ]);
    const savedId = after.provenance.reportId;
    const archived = await call('POST', root + '/calculations', {
      json: { jurisdiction: 'us', taxYear: 2025, archiveReportId: savedId },
    });
    expect(archived.status).toBe(200);
    const price = { type: 'set_unit_price', asset: 'BTC', unitPrice: '300' };
    expect((await correct(pair, { ...price, currency: 'USD' })).status).toBe(422);
    expect((await correct(pair, price)).status).toBe(422);
    const other = await report('jp');
    expect(other.transferMatches).toMatchObject([{ transferId: pair }]);
    expect(other.overrides).toMatchObject([
      { status: 'not_applicable', reason: 'currency_mismatch' },
    ]);
    expect((await correct(pair, { ...price, currency: 'JPY' })).status).toBe(201);
    expect((await correct(w, { type: 'revoke', overrideId: spent.id })).status).toBe(201);
    const restored = await report();
    expect(restored.transferMatches).toMatchObject([{ transferId: pair }]);
    expect(restored.overrides.map((o) => o.status)).toEqual([
      'revoked',
      'not_applicable',
      'applied',
    ]);
    expect(restored.issues.some((i) => i.kind === 'orphaned_override')).toBe(false);
    const saved = await call('GET', root + '/calculations/' + savedId);
    expect(saved.status).toBe(200);
    const recovered = await saved.json();
    expect(verifyReport(recovered, savedId).payload).toMatchObject({
      transferMatches: [],
      disposals: before.disposals,
    });
    expect((await correct(pair, price)).status).toBe(201);
  });

  it('dates corrections on matched sources by their own local transaction dates', async () => {
    const user = await newUser();
    const root = '/v1/users/' + user;
    const depositId = 'canonical:vault:receive';
    const withdrawalId = 'canonical:coinbase:send';
    const transferId = `transfer:${withdrawalId}>${depositId}`;
    const savePrice = async (eventId: string, note: string) =>
      OverrideSchema.parse(
        await (
          await call('POST', root + '/overrides', {
            json: {
              eventId,
              note,
              action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '100' },
            },
          })
        ).json(),
      );
    await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,id\n2025-01-01T05:05:00Z,deposit,BTC,0.99,receive',
      'vault',
    );
    const deposit = await savePrice(depositId, 'Original deposit receipt');
    await importCsv(
      user,
      'timestamp,type,sent_asset,sent_quantity,id\n2025-01-01T04:55:00Z,withdrawal,BTC,1,send',
    );
    const withdrawal = await savePrice(withdrawalId, 'Original withdrawal receipt');
    const transfer = await savePrice(transferId, 'Confirmed transfer fee');
    const report = async (taxYear: number) =>
      CalculationSchema.parse(
        await (
          await call('POST', root + '/calculations', {
            json: { jurisdiction: 'us', taxYear, timeZone: 'America/New_York' },
          })
        ).json(),
      );

    const first = await report(2024);
    expect(first.transferMatches).toMatchObject([{ transferId, withdrawalId, depositId }]);
    expect(first.correctionHistory).toEqual([withdrawal, transfer]);
    const second = await report(2025);
    expect(second.correctionHistory).toEqual([deposit]);
    expect(second.overrides).toContainEqual(
      expect.objectContaining({
        overrideId: deposit.id,
        status: 'event_not_found',
        reason: 'matched_transfer_source',
      }),
    );
    for (const source of [withdrawal, deposit]) {
      const issue = second.issues.find((entry) => entry.params['overrideId'] === source.id);
      expect(issue).toMatchObject({
        kind: 'orphaned_override',
        eventIds: [source.eventId],
        params: { eventId: source.eventId, reason: 'matched_transfer_source', transferId },
      });
      expect(issue?.message).toContain(transferId);
    }
    expect(second.overrides.find((outcome) => outcome.overrideId === transfer.id)).toMatchObject({
      status: 'applied',
    });
  });

  it('seals correction evidence and keeps the saved version after a revocation', async () => {
    const user = await newUser();
    await importCsv(user);
    const root = '/v1/users/' + user;
    const eventId = 'canonical:coinbase:t3';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const first = OverrideSchema.parse(
      await (
        await call('POST', root + '/overrides', {
          json: {
            eventId,
            action: { type: 'classify_withdrawal', as: 'own_wallet' },
            note: '自分のウォレット',
          },
        })
      ).json(),
    );
    const path = root + '/calculations';
    const original = await (await call('POST', path, { json: settings })).text();
    const report = CalculationSchema.parse(JSON.parse(original));
    const provenance = verifyReport(JSON.parse(original)).provenance;
    expect(report.correctionHistory).toEqual([first]);
    expect(digest(report.correctionHistory)).toBe(provenance.inputs.overrides);
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: provenance.reportId } }))
        .status,
    ).toBe(200);
    const action = { type: 'revoke', overrideId: first.id };
    expect((await call('POST', root + '/overrides', { json: { eventId, action } })).status).toBe(
      201,
    );
    const next = CalculationSchema.parse(
      await (await call('POST', path, { json: settings })).json(),
    );
    expect(next.correctionHistory).toHaveLength(2);
    expect(next.correctionHistory?.[1]).toMatchObject({ action });
    expect(next.correctionHistory?.[1]).not.toHaveProperty('note');
    expect(digest(next.correctionHistory)).toBe(next.provenance.inputs.overrides);
    const saved = path + '/' + provenance.reportId;
    const preview = await call('POST', saved + '/preview', { json: settings });
    expect(preview.status).toBe(200);
    const { correctionOutcomes } = ReportComparison.parse(await preview.json());
    expect(correctionOutcomes).toMatchObject({ added: 1, removed: 0, changed: 1 });
    expect(correctionOutcomes?.rows).toContainEqual({
      overrideId: first.id,
      eventId,
      before: { status: 'applied', details: true },
      after: { status: 'revoked', details: true },
    });
    expect(JSON.stringify(correctionOutcomes)).not.toContain('自分のウォレット');
    expect(
      (
        await call('POST', path, {
          json: { ...settings, archiveReportId: next.provenance.reportId },
        })
      ).status,
    ).toBe(200);
    const comparison = await call('GET', saved + '/compare?after=' + next.provenance.reportId);
    expect(comparison.status).toBe(200);
    expect(ReportComparison.parse(await comparison.json()).correctionOutcomes).toEqual(
      correctionOutcomes,
    );
    expect(await (await call('GET', path + '/' + provenance.reportId + '?verify=1')).text()).toBe(
      original,
    );
  });

  it('pins the viewed calculation, preserves its exact bytes across corrections and deduplicates saves', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/calculations';
    const calculate = (archiveReportId?: string) =>
      call('POST', path, { json: { jurisdiction: 'us', taxYear: 2025, archiveReportId } });
    const original = await (await calculate()).text();
    const first = verifyReport(JSON.parse(original)).provenance.reportId;
    expect(await (await call('GET', path)).json()).toEqual({ data: [], nextCursor: null });
    const saved = await calculate(first);
    expect(saved.headers.get('Content-Location')).toBe(path + '/' + first);
    expect(await saved.text()).toBe(original);
    const metadata = await (await call('GET', path)).json();
    expect(metadata).toEqual({
      data: [
        {
          id: first,
          jurisdiction: 'us',
          taxYear: 2025,
          timeZone: 'America/New_York',
          savedAt: expect.any(String),
        },
      ],
      nextCursor: null,
    });
    expect((await calculate(first)).status).toBe(200);
    expect(await (await call('GET', path)).json()).toEqual(metadata);
    await importCsv(user);
    expect((await calculate(first)).status).toBe(409);
    expect(await (await call('GET', path)).json()).toEqual(metadata);
    const changed = await (await calculate()).text();
    const second = verifyReport(JSON.parse(changed)).provenance.reportId;
    expect(second).not.toBe(first);
    expect((await calculate(second)).status).toBe(200);
    const read = await call('GET', path + '/' + first);
    expect(read.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await read.text()).toBe(original);
    expect(await (await call('GET', path + '/' + second)).text()).toBe(changed);
    const ids = [first, second].sort();
    expect(await (await call('GET', path + '?cursor=' + ids[0])).json()).toMatchObject({
      data: [{ id: ids[1] }],
      nextCursor: null,
    });
  });

  it('returns scoped baseline metadata across pages without changing the cursor or exposing the archive', async () => {
    const userId = await newUser();
    const { tenantId } = await createApiKey(database, 'direct', 'baseline-metadata');
    const id = (i: number) => i.toString(16).padStart(64, '0');
    const root = '/v1/users/' + userId + '/calculations';
    await withTenant(database, tenantId, async (tx) => {
      for (let i = 1; i <= 52; i++)
        await saveCalculation(tx, {
          tenantId,
          userId,
          id: id(i),
          jurisdiction: i === 1 ? 'jp' : 'us',
          taxYear: 2025,
          reportJson:
            i === 52
              ? 'not json'
              : JSON.stringify({
                  timeZone: i === 1 ? 'Asia/Tokyo' : 'America/Chicago',
                  fixture: 'sensitive',
                }),
        });
    });
    const list = async (query: string) => {
      const response = await call('GET', root + query);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const raw = await response.json();
      const parsed = SavedCalculationPage.parse(raw);
      expect(parsed).toEqual(raw);
      expect(JSON.stringify(raw)).not.toContain('sensitive');
      return parsed;
    };
    const first = await list('');
    expect(first.data).toHaveLength(50);
    expect(first.nextCursor).toBe(id(50));
    expect(first).not.toHaveProperty('baseline');
    const last = await list('?cursor=' + first.nextCursor);
    expect(last.data).toHaveLength(2);
    expect(last.data[1]).not.toHaveProperty('timeZone');
    expect(await list('?baseline=' + id(1))).toEqual({ ...first, baseline: first.data[0] });
    expect(await list('?baseline=' + id(52))).toEqual({ ...first, baseline: last.data[1] });
    expect(await list('?baseline=' + id(1) + '&cursor=' + id(50))).toEqual({
      ...last,
      baseline: first.data[0],
    });
    expect(await list('?baseline=' + id(1) + '&cursor=' + id(52))).toEqual({
      data: [],
      nextCursor: null,
      baseline: first.data[0],
    });
    expect(await list('?baseline=' + id(99))).toEqual({ ...first, baseline: null });
    const other = await newUser();
    const response = await call('GET', '/v1/users/' + other + '/calculations?baseline=' + id(1));
    expect(await response.json()).toEqual({ data: [], nextCursor: null, baseline: null });
    expect((await call('GET', root + '?baseline=' + id(1), { key: keyB })).status).toBe(404);
    expect((await call('GET', root + '?baseline=invalid')).status).toBe(400);
  });

  it('applies saved archive filters before the 50-row limit and keeps the baseline separate', async () => {
    const userId = await newUser();
    const other = await newUser();
    const { tenantId } = await createApiKey(database, 'direct', 'archive-filters');
    const id = (i: number) => i.toString(16).padStart(64, '0');
    const root = '/v1/users/' + userId + '/calculations';
    await withTenant(database, tenantId, async (tx) => {
      for (let i = 1; i <= 55; i++)
        await saveCalculation(tx, {
          tenantId,
          userId: i === 55 ? other : userId,
          id: id(i),
          jurisdiction: i === 1 || i === 4 ? 'jp' : 'us',
          taxYear: i === 1 || i === 3 ? 2024 : 2025,
          reportJson: JSON.stringify({ fixture: 'private archive contents' }),
        });
    });
    const list = async (query: string) => {
      const response = await call('GET', root + '?' + query);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const raw = await response.json();
      expect(JSON.stringify(raw)).not.toContain('private archive contents');
      expect(SavedCalculationPage.parse(raw)).toEqual(raw);
      return SavedCalculationPage.parse(raw);
    };
    const query = 'jurisdiction=us&taxYear=2025&baseline=' + id(1);
    const first = await list(query);
    expect(first).toMatchObject({
      filters: { jurisdiction: 'us', taxYear: 2025 },
      baseline: { id: id(1), jurisdiction: 'jp', taxYear: 2024 },
      nextCursor: id(53),
    });
    expect(first.data.map((row) => row.id)).toEqual([
      id(2),
      ...Array.from({ length: 49 }, (_, i) => id(i + 5)),
    ]);
    expect(await list(query + '&cursor=' + id(53))).toEqual({
      filters: { jurisdiction: 'us', taxYear: 2025 },
      data: [expect.objectContaining({ id: id(54) })],
      baseline: first.baseline,
      nextCursor: null,
    });
    expect((await list('jurisdiction=jp')).data.map((row) => row.id)).toEqual([id(1), id(4)]);
    expect((await list('taxYear=2024')).data.map((row) => row.id)).toEqual([id(1), id(3)]);
    expect(await list('taxYear=2100&baseline=' + id(55))).toEqual({
      filters: { taxYear: 2100 },
      data: [],
      nextCursor: null,
      baseline: null,
    });
    expect((await list('taxYear=2009')).data).toEqual([]);
    expect((await call('GET', root + '?' + query, { key: keyB })).status).toBe(404);
  });

  it('orders the filtered archive across a tie at the page boundary and keeps the baseline', async () => {
    const userId = await newUser();
    const { tenantId } = await createApiKey(database, 'direct', 'archive-order');
    const id = (i: number) => i.toString(16).padStart(64, '0');
    const root = '/v1/users/' + userId + '/calculations?';
    await withTenant(database, tenantId, async (tx) => {
      for (let i = 1; i <= 53; i++)
        await saveCalculation(tx, {
          tenantId,
          userId,
          id: id(i),
          jurisdiction: i === 53 ? 'jp' : 'us',
          taxYear: 2025,
          savedAt: new Date(i === 1 ? '2026-11-03' : i === 52 ? '2026-11-01' : '2026-11-02'),
          reportJson: '{}',
        });
    });
    const list = async (query: string) => {
      const response = await call('GET', root + query);
      expect(response.status).toBe(200);
      return SavedCalculationPage.parse(await response.json());
    };
    const unfiltered = await list('order=oldest');
    expect(unfiltered.filters).toEqual({ order: 'oldest' });
    expect(unfiltered.data[0]?.id).toBe(id(52));
    const ordered = [id(52), ...Array.from({ length: 50 }, (_, i) => id(i + 2)), id(1)];
    for (const order of ['oldest', 'newest']) {
      const query = 'jurisdiction=us&taxYear=2025&order=' + order + '&baseline=' + id(53);
      const expected = order === 'oldest' ? ordered : [...ordered].reverse();
      const first = await list(query);
      expect(first.filters).toEqual({ jurisdiction: 'us', taxYear: 2025, order });
      expect(first.nextCursor).toBe(expected[49]);
      expect(first.baseline?.id).toBe(id(53));
      const last = await list(query + '&cursor=' + first.nextCursor);
      expect(last.baseline).toEqual(first.baseline);
      expect(last.nextCursor).toBeNull();
      expect([...first.data, ...last.data].map((row) => row.id)).toEqual(expected);
    }
    expect((await list('')).data[0]?.id).toBe(id(1));
  });

  it('returns the previous filtered archive page across three pages in every order', async () => {
    const userId = await newUser();
    const other = await newUser();
    const { tenantId } = await createApiKey(database, 'direct', 'archive-back');
    const id = (i: number) => i.toString(16).padStart(64, '0');
    const ids: string[] = [];
    await withTenant(database, tenantId, async (tx) => {
      for (let i = 1; i <= 107; i++) {
        const owner = i === 65 ? other : userId;
        const jurisdiction = i === 70 ? 'jp' : 'us';
        const taxYear = i === 67 ? 2024 : 2025;
        if (owner === userId && jurisdiction === 'us' && taxYear === 2025) ids.push(id(i));
        await saveCalculation(tx, {
          tenantId,
          userId: owner,
          id: id(i),
          jurisdiction,
          taxYear,
          savedAt: new Date(i === 1 ? '2026-12-04' : '2026-12-03'),
          reportJson: '{}',
        });
      }
    });
    for (const order of ['', 'oldest', 'newest']) {
      const path =
        '/v1/users/' +
        userId +
        '/calculations?jurisdiction=us&taxYear=2025&baseline=' +
        id(70) +
        (order ? '&order=' + order : '');
      const page = async (cursor?: string) => {
        const response = await call('GET', path + (cursor ? '&cursor=' + cursor : ''));
        expect(response.status).toBe(200);
        return SavedCalculationPage.parse(await response.json());
      };
      const first = await page();
      const middle = await page(first.nextCursor!);
      const end = await page(middle.nextCursor!);
      expect(first.previousCursor).toBeUndefined();
      expect(middle.previousCursor).toBeUndefined();
      expect(end.previousCursor).toBe(first.nextCursor);
      expect(end.nextCursor).toBeNull();
      expect(end.data).toHaveLength(4);
      expect(end.baseline?.id).toBe(id(70));
      expect(await page(end.previousCursor)).toEqual(middle);
      const chronological = [...ids.slice(1), ids[0]];
      expect([...first.data, ...middle.data, ...end.data].map((row) => row.id)).toEqual(
        !order ? ids : order === 'oldest' ? chronological : chronological.reverse(),
      );
      if (order) expect((await page(id(65))).previousCursor).toBeUndefined();
    }
  });

  it('rejects malformed or repeated saved archive filters', async () => {
    const root = '/v1/users/' + (await newUser()) + '/calculations?';
    for (const query of [
      'taxYear=',
      'taxYear=2008',
      'taxYear=2101',
      'taxYear=2e3',
      'taxYear=2025.0',
      'taxYear=02025',
      'taxYear=2024&taxYear=2025',
      'jurisdiction=',
      'jurisdiction=US',
      'jurisdiction=us&jurisdiction=jp',
      'order=',
      'order=asc',
      'order=newest&order=oldest',
    ]) {
      expect((await call('GET', root + query)).status, query).toBe(400);
    }
  });

  it('lists only recorded time zones and keeps incomplete archive entries reachable', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/calculations';
    const ids: string[] = [];
    for (const settings of [
      { jurisdiction: 'us', taxYear: 2025, timeZone: 'America/Chicago' },
      { jurisdiction: 'jp', taxYear: 2025 },
    ]) {
      const original = await (await call('POST', path, { json: settings })).text();
      const archiveReportId = verifyReport(JSON.parse(original)).provenance.reportId;
      ids.push(archiveReportId);
      expect(
        await (await call('POST', path, { json: { ...settings, archiveReportId } })).text(),
      ).toBe(original);
    }
    const list = async () => {
      const response = await call('GET', path);
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      const raw = await response.json();
      const page = SavedCalculationPage.parse(raw);
      expect(page).toEqual(raw);
      expect(page.data.map((r) => r.id)).toEqual([...ids].sort());
      expect(page.data.find((r) => r.id === ids[1])?.timeZone).toBe('Asia/Tokyo');
      return page.data.find((r) => r.id === ids[0]);
    };
    expect(await list()).toHaveProperty('timeZone', 'America/Chicago');
    for (const text of [
      '{"nested":{"timeZone":"Asia/Tokyo"}}',
      '{"timeZone":null}',
      '{"timeZone":["UTC"]}',
      '{"timeZone":"secret fixture"}',
      'not JSON',
    ]) {
      await database.exec(
        `UPDATE svdt.saved_calculations SET report_json='${text}' WHERE user_id='${user}' AND id='${ids[0]}'`,
      );
      expect(await list()).not.toHaveProperty('timeZone');
    }
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
  });

  function fromEmptyQueue(afterOnly: number) {
    return {
      beforeOnly: 0,
      both: 0,
      afterOnly,
      unknownBefore: 0,
      unknownAfter: 0,
      becameKnown: 0,
      becameUnknown: 0,
    };
  }

  it('previews the current calculation without archiving, pins later pages and only saves the reviewed result', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const original = await (await call('POST', path, { json: settings })).json();
    const before = verifyReport(original).provenance.reportId;
    const save = (archiveReportId: string) =>
      call('POST', path, { json: { ...settings, archiveReportId } });
    expect((await save(before)).status).toBe(200);
    const originalHistory = await (await call('GET', path)).json();
    const preview = path + '/' + before + '/preview';
    const west = await call('POST', preview, {
      json: { ...settings, timeZone: 'America/Los_Angeles' },
    });
    const periods = ReportComparison.parse(await west.json()).periods;
    expect(periods).toEqual({
      before: { ...settings, timeZone: 'America/New_York', reportingCurrency: 'USD' },
      after: { ...settings, timeZone: 'America/Los_Angeles', reportingCurrency: 'USD' },
    });
    expect(await (await call('POST', preview, { json: settings })).json()).toMatchObject({
      before,
      after: before,
      changes: [],
      changedInputs: [],
      nextOffset: null,
    });
    const sales = Array.from(
      { length: 58 },
      (_, n) => `2025-05-01T10:00:00Z,trade,BTC,0.0001,USD,4,,,preview-${n}`,
    );
    expect((await importCsv(user, [CSV.split('\n')[0], ...sales].join('\n'))).status).toBe(201);
    const first = await call('POST', preview, { json: settings });
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    expect(first.status).toBe(200);
    const page = ReportComparison.parse(await first.json());
    const candidate = await (await call('POST', path, { json: settings })).json();
    const expected = compareReports(original, candidate);
    expect(page).toEqual({
      ...expected,
      issueCounts: fromEmptyQueue(sales.length),
      issueChanges: Array.from({ length: 10 }, (_, index) => ({
        before: null,
        after: { rank: index + 1, impactKnown: true },
        asset: 'BTC',
        kind: 'negative_balance',
        eventIds: [expect.stringMatching(/^canonical:coinbase:preview-/)],
      })),
      changes: expected.changes.slice(0, 50),
      totalChanges: expected.changes.length,
      nextOffset: 50,
    });
    const download = preview + '?download=1&after=' + page.after;
    const attachment = await call('POST', download, { json: settings });
    expect(attachment.status).toBe(200);
    expect(attachment.headers.get('Content-Disposition')).toBe(
      `attachment; filename="svdt-preview-${before}-${page.after}.json"`,
    );
    expect(attachment.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await attachment.json()).toEqual({
      ...expected,
      totalChanges: expected.changes.length,
      nextOffset: null,
    });
    for (const query of [
      '?download=1',
      '?download=1&offset=0&after=' + page.after,
      '?download=0&after=' + page.after,
      '?download=1&download=1&after=' + page.after,
      '?download=1&after=' + page.after + '&after=' + before,
    ]) {
      expect((await call('POST', preview + query, { json: settings })).status).toBe(400);
    }
    expect((await call('POST', download, { key: keyB, json: settings })).status).toBe(404);
    const nextPage = preview + '?after=' + page.after + '&offset=50';
    expect(await (await call('POST', nextPage, { json: settings })).json()).toMatchObject({
      before,
      after: page.after,
      issueCounts: page.issueCounts,
      issueChanges: page.issueChanges,
      changes: expected.changes.slice(50, 100),
    });
    expect((await call('POST', preview + '?offset=50', { json: settings })).status).toBe(400);
    expect(
      (await call('POST', preview, { json: { ...settings, archiveReportId: page.after } })).status,
    ).toBe(400);
    expect((await call('POST', preview, { json: { ...settings, taxYear: 2024 } })).status).toBe(
      422,
    );
    expect(
      (await call('POST', preview, { json: { ...settings, jurisdiction: 'jp' } })).status,
    ).toBe(422);
    expect((await call('POST', preview, { key: keyB, json: settings })).status).toBe(404);
    expect((await call('POST', preview, { key: null, json: settings })).status).toBe(401);
    const other = await newUser();
    expect((await call('POST', preview.replace(user, other), { json: settings })).status).toBe(404);
    expect(await (await call('GET', path)).json()).toEqual(originalHistory);
    expect((await importCsv(user)).status).toBe(201);
    expect((await call('POST', nextPage, { json: settings })).status).toBe(409);
    const stale = await call('POST', download, { json: settings });
    expect(stale.status).toBe(409);
    expect(stale.headers.get('Content-Disposition')).toBeNull();
    expect(await stale.json()).toMatchObject({ error: { code: 'report_changed' } });
    expect((await save(page.after)).status).toBe(409);
    expect(await (await call('GET', path)).json()).toEqual(originalHistory);
    const refreshed = ReportComparison.parse(
      await (await call('POST', preview, { json: settings })).json(),
    );
    expect((await save(refreshed.after)).headers.get('Content-Location')).toBe(
      path + '/' + refreshed.after,
    );
    expect(await (await call('GET', path + '/' + before)).json()).toEqual(original);
  });

  it('pages verified saved changes in offline comparison order and enforces ownership on both IDs', async () => {
    const user = await newUser();
    const path = '/v1/users/' + user + '/calculations';
    const save = async () => {
      const settings = { jurisdiction: 'us', taxYear: 2025 };
      const report = await (await call('POST', path, { json: settings })).json();
      const id = verifyReport(report).provenance.reportId;
      expect(
        (await call('POST', path, { json: { ...settings, archiveReportId: id } })).status,
      ).toBe(200);
      return { report, id };
    };
    const first = await save();
    const csv =
      CSV.split('\n').slice(0, 2).join('\n') +
      '\n' +
      Array.from(
        { length: 65 },
        (_, n) => `2025-06-01T10:00:00Z,trade,BTC,0.0001,USD,4,,,sale-${n}`,
      ).join('\n');
    expect((await importCsv(user, csv)).status).toBe(201);
    const second = await save();
    const expected = compareReports(first.report, second.report);
    expect(expected.changes.length).toBeGreaterThan(50);
    const compare = path + '/' + first.id + '/compare?after=' + second.id;
    const result = await call('GET', compare);
    expect(result.status).toBe(200);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    const page = await result.json();
    expect(page).toEqual({
      ...expected,
      issueCounts: fromEmptyQueue(0),
      changes: expected.changes.slice(0, 50),
      totalChanges: expected.changes.length,
      nextOffset: 50,
    });
    const downloadPath = compare + '&download=1';
    const download = await call('GET', downloadPath);
    expect(download.status).toBe(200);
    expect(download.headers.get('Content-Disposition')).toBe(
      `attachment; filename="svdt-comparison-${first.id}-${second.id}.json"`,
    );
    expect(download.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await download.json()).toEqual({
      ...expected,
      totalChanges: expected.changes.length,
      nextOffset: null,
    });
    expect((await call('GET', downloadPath + '&offset=50')).status).toBe(400);
    expect((await call('GET', downloadPath, { key: null })).status).toBe(401);
    expect((await call('GET', downloadPath, { key: keyB })).status).toBe(404);
    const next = await (await call('GET', compare + '&offset=50')).json();
    expect(next).toMatchObject({
      issueCounts: fromEmptyQueue(0),
      changes: expected.changes.slice(50, 100),
    });
    const last = await (
      await call('GET', compare + '&offset=' + (expected.changes.length - 1))
    ).json();
    expect(last).toMatchObject({ changes: expected.changes.slice(-1), nextOffset: null });
    expect(
      await (await call('GET', path + '/' + first.id + '/compare?after=' + first.id)).json(),
    ).toMatchObject({
      changedInputs: [],
      changes: [],
      totalChanges: 0,
      nextOffset: null,
    });
    expect((await call('GET', compare + '&offset=-1')).status).toBe(400);
    expect((await call('GET', compare, { key: null })).status).toBe(401);
    expect((await call('GET', compare, { key: keyB })).status).toBe(404);
    const other = await newUser();
    const otherPath = '/v1/users/' + other + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const otherId = verifyReport(await (await call('POST', otherPath, { json: settings })).json())
      .provenance.reportId;
    expect(
      (await call('POST', otherPath, { json: { ...settings, archiveReportId: otherId } })).status,
    ).toBe(200);
    expect(
      (await call('GET', otherPath + '/' + otherId + '/compare?after=' + second.id)).status,
    ).toBe(404);
    expect(
      (await call('GET', otherPath + '/' + second.id + '/compare?after=' + otherId)).status,
    ).toBe(404);
  });

  it('serves the original bytes of a historical engine envelope', async () => {
    const name = 'archive-legacy';
    const tenantId = await createTenant(database, name, 'Historical archive');
    const { key } = await createApiKey(database, name, 'replay');
    const userId = await newUser(key);
    const original = await readFile(
      new URL('./fixtures/us-2025-calculation-v0.4.0.json', import.meta.url),
      'utf8',
    );
    const reportJson = JSON.stringify(JSON.parse(original), null, 2) + '\n';
    const id = verifyReport(JSON.parse(reportJson)).provenance.reportId;
    await withTenant(database, tenantId, (tx) =>
      saveCalculation(tx, {
        tenantId,
        userId,
        jurisdiction: 'us',
        taxYear: 2025,
        id,
        reportJson,
      }),
    );
    const response = await call('GET', `/v1/users/${userId}/calculations/${id}`, { key });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.text()).toBe(reportJson);
    const path = `/v1/users/${userId}/calculations/${id}`;
    const verified = await call('GET', path + '?verify=1', { key });
    expect(verified.status).toBe(200);
    expect(verified.headers.get('Content-Location')).toBe(path);
    expect(await verified.text()).toBe(reportJson);
    expect((await call('GET', path + '?verify=no', { key })).status).toBe(400);
    expect((await call('GET', path + '?verify=1', { key: keyB })).status).toBe(404);
    const explain = '/explain?path=/disposals/0/gain';
    const historical = await call('GET', path + explain, { key });
    expect(historical.status).toBe(200);
    expect(await historical.json()).toMatchObject({
      reportId: id,
      value: '397.5',
      sourceTransactions: [{ archivedSourceHref: null }, { archivedSourceHref: null }],
      lotHistory: { status: 'recorded' },
    });
    expect(
      (await call('GET', path + '/sources?eventId=canonical:coinbase:t2', { key })).status,
    ).toBe(404);
    const comparePath = `/v1/users/${userId}/calculations/${id}/compare?after=`;
    expect((await call('GET', comparePath + id, { key })).status).toBe(200);
    // A valid historical document stored under the wrong key must fail identity verification.
    const wrongId = '1'.repeat(64);
    await withTenant(database, tenantId, (tx) =>
      saveCalculation(tx, {
        tenantId,
        userId,
        jurisdiction: 'us',
        taxYear: 2025,
        id: wrongId,
        reportJson,
      }),
    );
    expect((await call('GET', comparePath + wrongId, { key })).status).toBe(409);
    const badArchive = await call('GET', `/v1/users/${userId}/calculations/${wrongId}?verify=1`, {
      key,
    });
    expect(badArchive.status).toBe(409);
    expect(badArchive.headers.get('Content-Location')).toBeNull();
    const damagedUser = await newUser(key);
    await withTenant(database, tenantId, (tx) =>
      saveCalculation(tx, {
        tenantId,
        userId: damagedUser,
        jurisdiction: 'us',
        taxYear: 2025,
        id,
        reportJson: JSON.stringify({ ...JSON.parse(reportJson), reportingCurrency: 'JPY' }),
      }),
    );
    const damaged = await call('GET', `/v1/users/${damagedUser}/calculations/${id}?verify=1`, {
      key,
    });
    expect(
      (await call('GET', `/v1/users/${damagedUser}/calculations/${id}` + explain, { key })).status,
    ).toBe(409);
    expect(
      (await call('GET', `/v1/users/${userId}/calculations/${wrongId}` + explain, { key })).status,
    ).toBe(409);
    expect(damaged.status).toBe(409);
    expect(damaged.headers.get('Content-Location')).toBeNull();
    const invalidDownload = await call('GET', comparePath + wrongId + '&download=1', { key });
    expect(invalidDownload.status).toBe(409);
    expect(invalidDownload.headers.get('Content-Disposition')).toBeNull();
  });

  it('still serves saved bitFlyer warnings when a legacy source has duplicate headings', async () => {
    const { key, tenantId } = await createApiKey(database, 'direct', 'legacy-warning');
    const owner = await newUser(key);
    const warning = { line: 2, code: 'unsupported_type' as const, message: 'AssetLock Start' };
    const receipt = await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'wallet',
        importerId: 'bitflyer.trade-history.csv.v1',
        content: Buffer.from(
          '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,備考,備考\n2025/01/01 12:00:00,送付,ETH,-2,,,AssetLock Start,',
        ),
        filename: 'legacy.csv',
        encoding: 'utf-8',
        stats: { rows: 1, imported: 0, skipped: 0 },
        warnings: [warning],
        events: [],
      }),
    );
    const response = await call('GET', `/v1/users/${owner}/imports/${receipt.importId}/warnings`, {
      key,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      accountName: 'wallet',
      filename: 'legacy.csv',
      countsByCode: { unsupported_type: 1 },
      total: 1,
      data: [warning],
    });
  });

  it.each([
    [
      'coinbase',
      'ID,Timestamp,Transaction Type,Asset,Price Currency,Quantity Transacted',
      'tx-1,2025-01-01T03:00:00Z,Receive,BTC,USD,1',
    ],
    [
      'jpstd',
      '取引日時,取引種別,増加通貨名,減少通貨名,減少数量,手数料通貨,手数料数量,増加数量',
      '2025/01/01 12:00:00,受取,BTC,,,BTC,0.01,1',
    ],
    [
      'bitflyer',
      '取引日時,取引種別,通貨1,通貨2,通貨2数量,手数料,通貨1数量',
      '2025/01/01 12:00:00,受取,BTC,,,0.01,1',
    ],
  ])(
    'links earlier %s entries for populated extra cells on the original line only',
    async (format, header, row) => {
      const { key, tenantId } = await createApiKey(database, 'direct', 'legacy-extra-' + format);
      const owner = await newUser(key);
      // Model the older parser that discarded the unheaded part of 1,234.
      const before = parseExchangeCsv(header + '\n' + row, { accountId: 'wallet' });
      const ids = before.events.map((event) => event.id);
      expect(ids).toHaveLength(format === 'coinbase' ? 1 : 2);
      const csv = header + '\n' + row + ',234';
      await withTenant(database, tenantId, (tx) =>
        saveImport(tx, {
          tenantId,
          userId: owner,
          accountName: 'wallet',
          importerId: before.importer.id,
          content: Buffer.from(csv),
          filename: 'before.csv',
          encoding: 'utf-8',
          stats: { rows: 1, imported: 1, skipped: 0 },
          warnings: [],
          events: before.events,
        }),
      );
      const links = async (text: string, account = 'wallet') => {
        const receipt = ImportSchema.parse(
          await (await importCsv(owner, text, account, key)).json(),
        );
        expect(receipt.warnings).toMatchObject([{ line: 2, code: 'unrecognized_row' }]);
        const saved = await call(
          'GET',
          `/v1/users/${owner}/imports/${receipt.importId}/warnings?code=unrecognized_row`,
          { key },
        );
        expect(WarningPageSchema.parse(await saved.json()).data).toEqual(receipt.warnings);
        return receipt.warnings[0]!.previousEventIds;
      };
      expect(await links(csv)).toEqual(ids);
      expect(await links(csv, 'other-wallet')).toBeUndefined();
      expect(await links(csv + '\n')).toBeUndefined();
    },
  );

  it('links negative increases to original Japanese credits and fees by exact occurrence', async () => {
    const { key, tenantId } = await createApiKey(database, 'direct', 'jp-negative-review');
    const owner = await newUser(key);
    const csv = [
      '取引日時,取引種別,増加通貨名,増加数量,減少通貨名,減少数量,手数料通貨,手数料数量',
      '2025/01/01 12:00:00,受取,ETH,-2,,,ETH,0.01',
      '2025/01/01 12:00:00,受取,ETH,-2,,,ETH,0.01',
    ].join('\n');
    const id = 'jpstd:wallet:uqt86lxw9g';
    const event = { accountId: 'wallet', timestamp: '2025-01-01T03:00:00Z', sourceRef: 'line 2' };
    const received = { asset: 'ETH', quantity: '2' };
    await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'wallet',
        importerId: 'jp.industry-standard.csv.v1',
        content: Buffer.from(csv),
        filename: 'old.csv',
        encoding: 'utf-8',
        stats: { rows: 2, imported: 2, skipped: 0 },
        warnings: [],
        events: [
          { ...event, id, kind: 'external_deposit', received },
          { ...event, id: id + ':fee', kind: 'fee', fee: { asset: 'ETH', quantity: '0.01' } },
          { ...event, id: id + ':2', sourceRef: 'line 3', kind: 'external_deposit', received },
          { ...event, id: id + ':2:fee', kind: 'fee', fee: { asset: 'ETH', quantity: '0.01' } },
        ],
      }),
    );
    const read = async (content: string, account = 'wallet') => {
      const receipt = ImportSchema.parse(
        await (await importCsv(owner, content, account, key)).json(),
      );
      const saved = await call('GET', `/v1/users/${owner}/imports/${receipt.importId}/warnings`, {
        key,
      });
      expect(WarningPageSchema.parse(await saved.json()).data).toEqual(receipt.warnings);
      return receipt.warnings.map((w) => w.previousEventIds);
    };
    expect(await read(csv)).toEqual([[id, id + ':fee'], [id + ':2']]);
    expect(await read(csv + '\n')).toEqual([undefined, undefined]);
    expect(await read(csv, 'other-wallet')).toEqual([undefined, undefined]);
  });

  it('links a re-upload warning only to ledger entries backed by that source line, file and account', async () => {
    const { key, tenantId } = await createApiKey(database, 'direct', 'legacy-file-review');
    const owner = await newUser(key);
    const csv = [
      '取引日時,取引種別,通貨1,通貨1数量,通貨2,通貨2数量,手数料,備考',
      '2025/01/01 12:00:00,送付,BTC,-1,,,0.01,AssetLock Start',
      '2025/01/02 12:00:00,受取,BTC,2,,,,AssetLock End',
    ].join('\n');
    // IDs produced by the previous bitFlyer importer for this fixture.
    const first = 'bitflyer:wallet:25z2al276nx';
    const second = 'bitflyer:wallet:usj46x3wzo';
    const amount = { asset: 'BTC', quantity: '1' };
    const event = { accountId: 'wallet', timestamp: '2025-01-01T03:00:00Z', sourceRef: 'line 2' };
    await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'wallet',
        importerId: 'bitflyer.trade-history.csv.v1',
        content: Buffer.from(csv),
        filename: 'before.csv',
        encoding: 'utf-8',
        stats: { rows: 2, imported: 2, skipped: 0 },
        warnings: [],
        events: [
          { ...event, id: 'unrelated', kind: 'external_deposit', received: amount },
          { ...event, id: second + ':fee', kind: 'fee', fee: amount },
          { ...event, id: first, kind: 'external_withdrawal', sent: amount },
          { ...event, id: first + ':fee', kind: 'fee', fee: { ...amount, quantity: '0.01' } },
          {
            ...event,
            id: second,
            sourceRef: 'line 3',
            kind: 'external_deposit',
            received: amount,
          },
        ],
      }),
    );
    const warnings = async (user: string, value: string, account: string) => {
      const response = await importCsv(user, value, account, key);
      expect(response.status).toBe(201);
      const receipt = ImportSchema.parse(await response.json());
      const path = `/v1/users/${user}/imports/${receipt.importId}/warnings`;
      const saved = await call('GET', path + '?code=unsupported_type', { key });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({ accountName: account, data: receipt.warnings });
      return receipt.warnings.map((w) => w.previousEventIds);
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await warnings(owner, csv, 'wallet')).toEqual([[first, first + ':fee'], [second]]);
    }
    expect(await warnings(owner, csv + '\n', 'wallet')).toEqual([undefined, undefined]);
    expect(await warnings(owner, csv, 'other-wallet')).toEqual([undefined, undefined]);
    expect(await warnings(await newUser(key), csv, 'wallet')).toEqual([undefined, undefined]);
    const receipt = ImportSchema.parse(await (await importCsv(owner, csv, 'wallet', key)).json());
    const pagePath = `/v1/users/${owner}/imports/${receipt.importId}/warnings?limit=1`;
    // Older receipts have the same CSV and warning text but no recorded candidate IDs.
    const old = await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'wallet',
        importerId: receipt.importer.id,
        content: Buffer.from(csv),
        filename: 'before.csv',
        encoding: 'utf-8',
        stats: receipt.stats,
        warnings: receipt.warnings.map(({ line, code, message }) => ({ line, code, message })),
        events: [],
      }),
    );
    const sourceRead = vi.spyOn(db, 'getImportSource');
    try {
      const expected = {
        accountName: 'wallet',
        countsByCode: { unsupported_type: 2 },
        total: 2,
        data: [receipt.warnings[1]],
      };
      const current = await (await call('GET', pagePath + '&offset=1', { key })).json();
      expect(current).toEqual({ ...expected, filename: 'history.csv' });
      expect(sourceRead).not.toHaveBeenCalled();
      const legacy = await call(
        'GET',
        `/v1/users/${owner}/imports/${old.importId}/warnings?limit=1&offset=1`,
        { key },
      );
      expect(await legacy.json()).toEqual({ ...expected, filename: 'before.csv' });
      expect(sourceRead).toHaveBeenCalledTimes(1);
    } finally {
      sourceRead.mockRestore();
    }
    await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'wallet',
        importerId: 'bitflyer.trade-history.csv.v1',
        content: Buffer.from(csv + '\n'),
        filename: 'updated.csv',
        encoding: 'utf-8',
        stats: { rows: 2, imported: 1, skipped: 1 },
        warnings: [],
        events: [{ ...event, id: first, kind: 'external_withdrawal', sent: amount }],
      }),
    );
    const reread = await call('GET', pagePath, { key });
    expect(reread.headers.get('Cache-Control')).toContain('no-store');
    expect(await reread.json()).toMatchObject({
      total: 2,
      data: [{ line: 2, previousEventIds: [first + ':fee'] }],
    });
    expect(await (await call('GET', pagePath + '&offset=1', { key })).json()).toMatchObject({
      total: 2,
      data: [{ line: 3, previousEventIds: [second] }],
    });
  });

  it('links a rejected Coinbase conversion to the trade imported from the same source', async () => {
    const { key, tenantId } = await createApiKey(database, 'direct', 'coinbase-conversion-review');
    const owner = await newUser(key);
    const csv = [
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Notes',
      'split,2025-01-01T00:00:00Z,Convert,ETH,1,USD,Converted 1 ETH to 1 234 SOL',
      'other,2025-01-02T00:00:00Z,Convert,ETH,1,USD,Could not read note',
    ].join('\n');
    const id = 'coinbase:wallet:split';
    const original = {
      tenantId,
      userId: owner,
      accountName: 'wallet',
      importerId: 'coinbase.transactions.csv.v2',
      content: Buffer.from(csv),
      filename: 'conversions.csv',
      encoding: 'utf-8' as const,
    };
    await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        ...original,
        stats: { rows: 2, imported: 1, skipped: 0 },
        warnings: [],
        events: [
          {
            id,
            kind: 'trade',
            accountId: 'wallet',
            timestamp: '2025-01-01T00:00:00Z',
            sourceRef: 'line 2',
            sent: { asset: 'ETH', quantity: '1' },
            received: { asset: '234', quantity: '1' },
          },
        ],
      }),
    );
    const upload = async (source: string) => {
      const response = await importCsv(owner, source, 'wallet', key);
      expect(response.status).toBe(201);
      return ImportSchema.parse(await response.json());
    };
    const receipt = await upload(csv);
    expect(receipt.upserted).toBe(0);
    expect(receipt.warnings.map((w) => w.previousEventIds)).toEqual([[id], undefined]);
    const stored = receipt.warnings.map(({ line, code, message }) => ({ line, code, message }));
    const legacy = await withTenant(database, tenantId, (tx) =>
      saveImport(tx, { ...original, stats: receipt.stats, warnings: stored, events: [] }),
    );
    const readSource = vi.spyOn(db, 'getImportSource');
    try {
      for (const saved of [receipt, legacy]) {
        const response = await call(
          'GET',
          `/v1/users/${owner}/imports/${saved.importId}/warnings?code=unrecognized_row`,
          { key },
        );
        expect(await response.json()).toMatchObject({ total: 2, data: receipt.warnings });
        expect(readSource).toHaveBeenCalledTimes(saved === receipt ? 0 : 1);
      }
    } finally {
      readSource.mockRestore();
    }
    expect((await upload(csv + '\n')).warnings.map((w) => w.previousEventIds)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('links an unknown bitbank order side only to an earlier brokerage order', async () => {
    const user = await newUser();
    const header = '注文ID,通貨,売/買,数量,指値価格,売買日時';
    const order = '700,btc,買,1,20,2025/02/01 12:00:00';
    const unknown = order.replace('買', '予約');
    const send = async (account: string, ...rows: string[]) => {
      const response = await importCsv(user, [header, ...rows].join('\n'), account);
      expect(response.status).toBe(201);
      return ImportSchema.parse(await response.json());
    };
    const before = await send('venue', unknown);
    const saved = async (id: string, offset = 0) => {
      const path = `/v1/users/${user}/imports/${id}/warnings?limit=1&offset=${offset}`;
      return WarningPageSchema.parse(await (await call('GET', path)).json()).data[0];
    };
    await send('venue', order);
    expect(await saved(before.importId)).not.toHaveProperty('previousEventIds');
    expect((await send('other', unknown)).warnings[0]).not.toHaveProperty('previousEventIds');
    const receipt = await send('venue', unknown.replace('700', '701'), unknown);
    expect(receipt.upserted).toBe(0);
    expect(receipt.warnings[0]).not.toHaveProperty('previousEventIds');
    expect(receipt.warnings[1]).toMatchObject({
      line: 3,
      code: 'unsupported_type',
      previousEventIds: ['bitbank:brokerage:venue:700'],
    });
    expect(await saved(receipt.importId, 1)).toEqual(receipt.warnings[1]);
    await send('venue', order);
    expect(await saved(receipt.importId, 1)).not.toHaveProperty('previousEventIds');
  });

  it('keeps bitbank warning links scoped to an earlier exchange fill across changed files', async () => {
    const user = await newUser();
    const header =
      '注文id,取引id,通貨ペア,現物/信用,タイプ,売/買,数量,価格,実現損益,発生手数料,実現手数料,実現利息,m/t,取引日時';
    const fill = '101,700,sol_jpy,現物,limit,buy,1,15000,,10,10,,taker,2025-01-01 09:00:00';
    const send = async (account: string, ...rows: string[]) => {
      const response = await importCsv(user, [header, ...rows].join('\n'), account);
      expect(response.status).toBe(201);
      return ImportSchema.parse(await response.json());
    };
    expect((await send('venue', fill)).upserted).toBe(1);
    const wrong = fill + ',extra';
    expect((await send('other', wrong)).warnings[0]).not.toHaveProperty('previousEventIds');
    const receipt = await send('venue', fill.replace(',700,', ',701,'), fill, wrong);
    const id = 'bitbank:execution:venue:700';
    expect(receipt.upserted).toBe(1);
    expect(receipt.warnings).toMatchObject([
      { line: 3, previousEventIds: [id], messageJa: expect.any(String) },
      { line: 4, previousEventIds: [id], messageJa: expect.any(String) },
    ]);
    const path = `/v1/users/${user}/imports/${receipt.importId}/warnings?limit=1&offset=1`;
    const read = async () => WarningPageSchema.parse(await (await call('GET', path)).json());
    expect(await read()).toMatchObject({ total: 2, data: [receipt.warnings[1]] });
    await send('venue', fill);
    expect((await read()).data[0]).not.toHaveProperty('previousEventIds');
  });

  it('links rejected GMO executions across statements only while the earlier fill survives', async () => {
    const owner = await newUser();
    const header =
      '日時,精算区分,日本円受渡金額,約定ID,建玉ID,銘柄名,取引区分,売買区分,約定数量,約定金額,注文手数料,レバレッジ手数料,送付手数料';
    const fill = '2025/02/01 12:29,取引所現物取引,12170,7001,,BTC,,売,0.001,12171,1,,';
    const upload = async (rows: string[], account = 'gmo') => {
      const result = await importCsv(owner, [header, ...rows].join('\n'), account);
      expect(result.status).toBe(201);
      return ImportSchema.parse(await result.json());
    };
    const id = 'gmo:gmo:exchange:7001';
    const original = await upload([fill]);
    const other = fill.replace('7001', '7002');
    const mixed = [
      other,
      fill,
      fill + '0.01',
      fill.replace('取引所現物取引', '販売所取引') + '0.01',
    ];
    const rejected = await upload(mixed);
    expect(rejected.upserted).toBe(1);
    expect(rejected.warnings.map((w) => [w.line, w.previousEventIds])).toEqual([
      [3, [id]],
      [4, [id]],
      [5, undefined],
    ]);
    const path =
      '/v1/users/' +
      owner +
      '/imports/' +
      rejected.importId +
      '/warnings?code=unrecognized_row&limit=1&offset=1';
    const page = async () => WarningPageSchema.parse(await (await call('GET', path)).json());
    expect(await page()).toMatchObject({ total: 3, data: [{ line: 4, previousEventIds: [id] }] });
    const { tenantId } = await createApiKey(database, 'direct', 'gmo-legacy');
    const legacy = await withTenant(database, tenantId, (tx) =>
      saveImport(tx, {
        tenantId,
        userId: owner,
        accountName: 'gmo',
        importerId: rejected.importer.id,
        content: Buffer.from([header, ...mixed].join('\n')),
        filename: 'legacy.csv',
        encoding: 'utf-8',
        stats: rejected.stats,
        events: [],
        warnings: rejected.warnings.map(({ line, code, message }) => ({ line, code, message })),
      }),
    );
    const oldPage = await call('GET', path.replace(rejected.importId, legacy.importId));
    expect(await oldPage.json()).toMatchObject({ data: [{ line: 4, previousEventIds: [id] }] });
    const ledger = LedgerExport.parse(
      await (await call('GET', '/v1/users/' + owner + '/ledger-export')).json(),
    );
    expect(ledger.events.find((row) => row.event.id === id)).toMatchObject({
      importId: original.importId,
    });
    expect((await upload([fill + '0.01'], 'other')).warnings[0]?.previousEventIds).toBeUndefined();
    for (const invalid of [fill.replace('2025/', 'bad/'), fill.replace('0.001', 'bad')]) {
      expect((await upload([invalid])).warnings[0]?.previousEventIds).toEqual([id]);
    }
    const duplicate = await upload([fill, fill]);
    expect(duplicate.warnings).toMatchObject([{ code: 'assumption' }]);
    expect(duplicate.warnings[0]?.previousEventIds).toBeUndefined();
    expect((await page()).data[0]).not.toHaveProperty('previousEventIds');
  });

  it('preserves a Coinbase reward when a re-import omits its valuation currency', async () => {
    const owner = await newUser();
    const header =
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal';
    const row = 'reward,2025-01-01T00:00:00Z,Rewards Income,ETH,1,';
    const upload = (rows: string[]) => importCsv(owner, [header, ...rows].join('\n'), 'cb');
    expect((await upload([row + 'USD,12'])).status).toBe(201);
    const changed = await upload([row + ',10', 'next,2025-01-02T00:00:00Z,Receive,ETH,2,USD,20']);
    expect(changed.status).toBe(201);
    expect(ImportSchema.parse(await changed.json())).toMatchObject({
      upserted: 1,
      stats: { rows: 2, imported: 1 },
      warnings: [{ line: 2, code: 'invalid_number' }],
    });
    const ledger = LedgerExport.parse(
      await (await call('GET', '/v1/users/' + owner + '/ledger-export')).json(),
    );
    expect(ledger.events.map(({ event }) => event)).toMatchObject([
      { id: 'coinbase:cb:reward', received: { value: { amount: '12', currency: 'USD' } } },
      { id: 'coinbase:cb:next', received: { value: { amount: '20', currency: 'USD' } } },
    ]);
  });

  it('archives the stated fiat value and physical row of a Coinbase reward from a mixed upload', async () => {
    const owner = await newUser();
    const header =
      'ID,Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Subtotal,Notes';
    const csv = [
      '"export\rnotes"',
      header,
      'bad,2025-01-09T00:00:00Z,Convert,,1,USD,10,"Converted 0,25 ETH to 1 BTC"',
      'bad-value,2025-01-10T00:00:00Z,Rewards Income,ETH,1,USD,"1,25",',
      'split-amount,2025-01-10T01:00:00Z,Rewards Income,ETH,1,USD,1$2.50,',
      'valid,2025-01-11T00:00:00Z,Rewards Income,ETH,2,fiat:USD,"1,234.50",',
      'zero-units,2025-01-12T00:00:00Z,Rewards Income,ETH,-0.00,USD,10000,',
      'split-conversion,2025-01-13T00:00:00Z,Convert,ETH,1,USD,10,Converted 1 ETH to 1 234 SOL',
    ].join('\r\n');
    const uploaded = await importCsv(owner, csv);
    expect(uploaded.status).toBe(201);
    const receipt = ImportSchema.parse(await uploaded.json());
    expect(receipt.upserted).toBe(1);
    expect(receipt.warnings.map(({ line, code }) => [line, code])).toEqual([
      [4, 'invalid_number'],
      [5, 'invalid_number'],
      [6, 'invalid_number'],
      [8, 'invalid_number'],
      [9, 'unrecognized_row'],
    ]);

    const path = `/v1/users/${owner}/calculations`;
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const report = await (await call('POST', path, { json: settings })).json();
    expect(CalculationSchema.parse(report).income).toMatchObject([{ value: '1234.5' }]);
    const reportId = verifyReport(report).provenance.reportId;
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const figure = FigureExplanation.parse(
      await (await call('GET', path + '/' + reportId + '/explain?path=/income/0/value')).json(),
    );
    const [source] = figure.sourceTransactions;
    expect(source?.eventId).toBe('coinbase:coinbase:valid');
    const saved = await call('GET', source!.archivedSourceHref!);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      importId: receipt.importId,
      importerId: receipt.importer.id,
      sourceRows: {
        rows: [
          {
            line: 7,
            fields: [
              'valid',
              '2025-01-11T00:00:00Z',
              'Rewards Income',
              'ETH',
              '2',
              'fiat:USD',
              '1,234.50',
              '',
            ],
          },
        ],
      },
    });
  });

  it('uses canonical fiat income and deposit basis when calculating a US report', async () => {
    const owner = await newUser();
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,value,value_currency,cost_basis,cost_basis_currency',
      '2025-01-01T00:00:00Z,deposit,,,ETH,1,,,600,fiat:USD',
      '2025-02-01T00:00:00Z,trade,ETH,1,USD,800,,,,',
      '2025-03-01T00:00:00Z,income,,,BTC,0.1,100,fiat:USD,,',
    ].join('\n');
    const uploaded = await importCsv(owner, csv, 'wallet');
    expect(uploaded.status).toBe(201);
    expect(ImportSchema.parse(await uploaded.json()).warnings).toEqual([]);
    const report = await call('POST', `/v1/users/${owner}/calculations`, {
      json: { jurisdiction: 'us', taxYear: 2025 },
    });
    expect(report.status).toBe(200);
    const { income, disposals } = CalculationSchema.parse(await report.json());
    expect(income).toMatchObject([{ value: '100' }]);
    expect(disposals).toMatchObject([{ costBasis: '600', proceeds: '800', gain: '200' }]);
  });

  it('uses the separate withdrawal fee value on import and ledger CSV restore', async () => {
    const owner = await newUser();
    const wallet = 'wallet';
    await importCsv(
      owner,
      [
        'timestamp,type,id,sent_asset,sent_quantity,received_asset,received_quantity',
        '2025-01-01T00:00:00Z,trade,buy-btc,USD,100,BTC,0.001',
        '2025-01-01T00:01:00Z,trade,buy-eth,USD,2000,ETH,1',
      ].join('\n'),
      wallet,
    );
    const original = await importCsv(
      owner,
      [
        'timestamp,type,id,sent_asset,sent_quantity,value,value_currency,fee_asset,fee_quantity,fee_value,fee_value_currency',
        '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,2500,USD,BTC,0.0001,7.25,fiat:USD',
      ].join('\n'),
      wallet,
    );
    expect(ImportSchema.parse(await original.json())).toMatchObject({ upserted: 2, warnings: [] });

    const download = await call('GET', '/v1/users/' + owner + '/ledger-export?format=csv');
    expect(download.status).toBe(200);
    const restored = await newUser();
    const uploaded = await importCsv(restored, await download.text(), wallet);
    expect(ImportSchema.parse(await uploaded.json())).toMatchObject({ upserted: 4, warnings: [] });
    for (const user of [owner, restored]) {
      const report = await call('POST', '/v1/users/' + user + '/calculations', {
        json: { jurisdiction: 'us', taxYear: 2025 },
      });
      expect(report.status).toBe(200);
      const { disposals } = CalculationSchema.parse(await report.json());
      expect(disposals).toContainEqual(
        expect.objectContaining({
          kind: 'fee',
          proceeds: '7.25',
          costBasis: '10',
          gain: '-2.75',
        }),
      );
    }
  });

  it.each([
    [',USD,,', 'invalid_number', ''],
    ['3000 JPY,USD,,', 'invalid_number', ''],
    ['3000,USD,BTC,0 ETH', 'invalid_number', ''],
    ['3000,USD,,,unexpected', 'unrecognized_row', ''],
    ['3000,USD,,,svdt-ledger-v2', 'unrecognized_row', ',ledger_format'],
    ['3000,USD,,,future-encoding', 'unrecognized_row', ',text_encoding'],
  ] as const)('retains the withdrawal and fee on %s', async (fields, code, extraHeader) => {
    const owner = await newUser();
    const header =
      'timestamp,type,id,sent_asset,sent_quantity,value,value_currency,fee_asset,fee_quantity' +
      extraHeader;
    const original = '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,2500,USD,BTC,0.001';
    const upload = (rows: string[]) => importCsv(owner, [header, ...rows].join('\n'), 'wallet');
    await upload([original]);
    const correction = await upload([
      '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,' + fields,
      '2025-02-02T00:00:00Z,withdrawal,next,ETH,1,0,USD,,',
    ]);
    expect(ImportSchema.parse(await correction.json())).toMatchObject({
      upserted: 1,
      supersededWithdrawalFees: 0,
      stats: { rows: 2, imported: 1 },
      warnings: [{ line: 2, code }],
    });
    const ledger = LedgerExport.parse(
      await (await call('GET', '/v1/users/' + owner + '/ledger-export')).json(),
    );
    expect(ledger.events.map((e) => e.event)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'canonical:wallet:out',
          sent: { asset: 'ETH', quantity: '1', value: { amount: '2500', currency: 'USD' } },
        }),
        expect.objectContaining({ id: 'canonical:wallet:out:fee', kind: 'fee' }),
        expect.objectContaining({
          id: 'canonical:wallet:next',
          sent: { asset: 'ETH', quantity: '1', value: { amount: '0', currency: 'USD' } },
        }),
      ]),
    );
  });

  it('never saves a withdrawal fee from a rejected repeated row, even across a write batch', async () => {
    const owner = await newUser();
    const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
    const item = (id: string) => '2025-02-01T00:00:00Z,withdrawal,' + id + ',ETH,1,';
    const upload = async (rows: string[]) =>
      ImportSchema.parse(
        await (await importCsv(owner, [header, ...rows].join('\n'), 'wallet')).json(),
      );
    const receipt = await upload([
      item('out') + ',',
      ...Array.from({ length: 498 }, (_, i) => item('extra' + i) + ','),
      item('ok') + 'BTC,0.01',
      item('out') + 'BTC,0.02',
    ]);
    expect(receipt).toMatchObject({
      upserted: 501,
      skippedWithdrawalPairs: 1,
      conflicts: ['canonical:wallet:out'],
    });
    const ledger = LedgerExport.parse(
      await (await call('GET', '/v1/users/' + owner + '/ledger-export')).json(),
    );
    expect(ledger.events.filter((e) => e.event.kind === 'fee').map((e) => e.id)).toEqual([
      'canonical:wallet:ok:fee',
    ]);
    const firstFee = await upload([
      '2025-02-01T00:00:00Z,fee,first:fee,,,ETH,0.7',
      item('first') + 'ETH,0.01',
    ]);
    expect(firstFee).toMatchObject({
      upserted: 1,
      skippedWithdrawalPairs: 1,
      conflicts: ['canonical:wallet:first:fee'],
    });
    // Two colliding event IDs still identify just one skipped source pair.
    const repeated = await upload([item('same') + 'ETH,0.05', item('same') + 'BTC,0.2']);
    expect(repeated).toMatchObject({
      upserted: 2,
      skippedWithdrawalPairs: 1,
      conflicts: ['canonical:wallet:same', 'canonical:wallet:same:fee'],
    });
    const retry = await upload([item('same') + 'BTC,0.2']);
    expect(retry).toMatchObject({ upserted: 2, skippedWithdrawalPairs: 0, conflicts: [] });
    const removed = await upload([item('same') + ',']);
    const conflicts = (id: string, user = owner) =>
      '/v1/users/' + user + '/imports/' + id + '/conflicts.csv';
    const exported = await call('GET', conflicts(repeated.importId));
    expect(exported.status).toBe(200);
    expect(exported.headers.get('cache-control')).toBe('private, no-store');
    expect(exported.headers.get('content-disposition')).toContain('svdt-import-conflicts.csv');
    const columns = 'issue,source_line,first_id_line,pair_member\r\n';
    expect(await exported.text()).toBe(
      columns + 'repeated_id,3,2,withdrawal\r\nrepeated_id,3,2,fee\r\n',
    );
    expect(await (await call('GET', conflicts(firstFee.importId))).text()).toBe(
      columns + 'repeated_id,3,2,fee\r\n',
    );
    expect((await call('GET', conflicts(repeated.importId, await newUser()))).status).toBe(404);
    expect((await call('GET', conflicts(retry.importId))).status).toBe(404);
    expect((await call('GET', conflicts(repeated.importId) + '?offset=1')).status).toBe(400);
    expect(repeated.hasConflictReport).toBe(true);
    expect(retry).not.toHaveProperty('hasConflictReport');
    for (const query of ['', '?includeChecksums=true']) {
      const response = await call('GET', '/v1/users/' + owner + '/imports' + query);
      const history = ImportListSchema.parse(await response.json()).data;
      const details = (id: string) => history.find((row) => row.id === id)?.writeDetails;
      expect(history.find((row) => row.id === repeated.importId)?.hasConflictReport).toBe(true);
      expect(history.find((row) => row.id === retry.importId)).not.toHaveProperty(
        'hasConflictReport',
      );
      expect(details(repeated.importId)).toEqual({
        conflictCount: 2,
        skippedWithdrawalPairs: 1,
        supersededWithdrawalFees: 0,
      });
      expect(details(retry.importId)).toEqual({
        conflictCount: 0,
        skippedWithdrawalPairs: 0,
        supersededWithdrawalFees: 0,
      });
      expect(details(removed.importId)).toEqual({
        conflictCount: 0,
        skippedWithdrawalPairs: 0,
        supersededWithdrawalFees: 1,
      });
      expect(JSON.stringify(history)).not.toContain('canonical:wallet:same');
    }
  });

  it.each(['parent', 'fee'])(
    'keeps a withdrawal together when a restored %s belongs to another account',
    async (part) => {
      const owner = await newUser();
      const parent = 'canonical:wallet:out';
      const other = part === 'parent' ? parent : parent + ':fee';
      const imported = await importCsv(
        owner,
        [
          'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity,ledger_format,account',
          '2025-01-01T00:00:00Z,' +
            (part === 'parent'
              ? 'withdrawal,' + other + ',ETH,2,,'
              : 'fee,' + other + ',,,BTC,0.4') +
            ',svdt-ledger-v1,wallet',
        ].join('\n'),
        'restored',
      );
      expect(ImportSchema.parse(await imported.json())).toMatchObject({ upserted: 1 });
      const response = await importCsv(
        owner,
        [
          'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity',
          '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,BTC,0.02',
          '2025-02-01T00:00:00Z,withdrawal,unrelated,ETH,3,,',
        ].join('\n'),
        'wallet',
      );
      const receipt = ImportSchema.parse(await response.json());
      expect(receipt).toMatchObject({
        upserted: 1,
        skippedWithdrawalPairs: 1,
        conflicts: [other],
        hasConflictReport: true,
      });
      const report = await call(
        'GET',
        '/v1/users/' + owner + '/imports/' + receipt.importId + '/conflicts.csv',
      );
      expect(await report.text()).toBe(
        'issue,source_line,first_id_line,pair_member\r\nother_account,2,,' +
          (part === 'parent' ? 'withdrawal' : 'fee') +
          '\r\n',
      );
      const ledger = LedgerExport.parse(
        await (await call('GET', '/v1/users/' + owner + '/ledger-export')).json(),
      );
      expect(ledger.events.map((e) => e.id).sort()).toEqual(
        [other, 'canonical:wallet:unrelated'].sort(),
      );
      expect(ledger.events.find((e) => e.id === other)?.accountName).toBe('restored');
    },
  );

  it('locates rejected writes and later repeats across multiline CSV records', async () => {
    const owner = await newUser();
    const restored = await importCsv(
      owner,
      [
        'timestamp,type,id,sent_asset,sent_quantity,ledger_format,account',
        '2025-01-01T00:00:00Z,withdrawal,canonical:wallet:out,ETH,2,svdt-ledger-v1,wallet',
      ].join('\n'),
      'restored',
    );
    expect(ImportSchema.parse(await restored.json()).upserted).toBe(1);
    const response = await importCsv(
      owner,
      [
        'timestamp,type,id,sent_asset,sent_quantity,notes',
        '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,"private\nnote"',
        '2025-02-02T00:00:00Z,withdrawal,out,ETH,2,',
      ].join('\n'),
      'wallet',
    );
    const receipt = ImportSchema.parse(await response.json());
    expect(receipt).toMatchObject({ upserted: 0, hasConflictReport: true });
    const report = await call(
      'GET',
      '/v1/users/' + owner + '/imports/' + receipt.importId + '/conflicts.csv',
    );
    expect(await report.text()).toBe(
      'issue,source_line,first_id_line,pair_member\r\nother_account,2,,\r\nrepeated_id,4,2,\r\n',
    );
  });

  it('retires only a fee generated by the corrected withdrawal and keeps archived evidence', async () => {
    const owner = await newUser();
    const prefix = '/v1/users/' + owner;
    const header =
      'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity,fee_value,fee_value_currency';
    const withdrawal = '2025-02-01T00:00:00Z,withdrawal,out,ETH,1,';
    const upload = (rows: string[]) => importCsv(owner, [header, ...rows].join('\n'), 'wallet');
    const original = await upload([withdrawal + 'BTC,0.0001,7.25,USD']);
    const originalId = ImportSchema.parse(await original.json()).importId;
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const report = await (await call('POST', prefix + '/calculations', { json: settings })).json();
    const reportId = verifyReport(report).provenance.reportId;
    const path = prefix + '/calculations/' + reportId;
    expect(
      (
        await call('POST', prefix + '/calculations', {
          json: { ...settings, archiveReportId: reportId },
        })
      ).status,
    ).toBe(200);
    const feeId = 'canonical:wallet:out:fee';
    const ids = async () =>
      LedgerExport.parse(await (await call('GET', prefix + '/ledger-export')).json()).events.map(
        (e) => e.id,
      );
    // A ledger selection represents individual events. Restoring only the parent must leave the fee alone.
    const single = await call(
      'GET',
      prefix + '/ledger-export/selection?kind=external_withdrawal&format=csv',
    );
    expect(single.status).toBe(200);
    await importCsv(owner, await single.text(), 'wallet');
    expect(await ids()).toContain(feeId);
    await upload([withdrawal + 'BTC,-1,,']);
    expect(await ids()).toContain(feeId);
    for (const [noFee, count] of [
      [',,,', 1],
      ['BTC,0,,', 0],
    ] as const) {
      const correction = await upload([withdrawal + noFee]);
      expect(correction.status).toBe(201);
      expect(await correction.json()).toMatchObject({ supersededWithdrawalFees: count });
      expect(await ids()).toEqual(['canonical:wallet:out']);
    }
    const current = CalculationSchema.parse(
      await (await call('POST', prefix + '/calculations', { json: settings })).json(),
    );
    expect(current.disposals.filter((d) => d.kind === 'fee')).toHaveLength(0);
    const archived = await call('GET', path + '/explain?path=/disposals/0/proceeds');
    const source = FigureExplanation.parse(await archived.json()).sourceTransactions.find(
      (e) => e.eventId === feeId,
    )!;
    expect(source.archivedSourceHref).toBeTruthy();
    const evidence = await call('GET', source.archivedSourceHref!);
    expect(await evidence.json()).toMatchObject({
      importId: originalId,
      sourceRows: { rows: [{ line: 2 }] },
    });
    expect(
      await (await call('GET', prefix + '/events?eventId=' + encodeURIComponent(feeId))).json(),
    ).toMatchObject({ data: [] });
    const restoredFee = await upload([withdrawal + 'BTC,0.0001,8.50,USD']);
    expect(ImportSchema.parse(await restoredFee.json()).upserted).toBe(2);
    expect(await ids()).toContain(feeId);
    await upload([withdrawal + 'BTC,0,,']);
    expect(await ids()).not.toContain(feeId);
    // An independently imported fee can legitimately have the same literal ID.
    const independent = '2025-02-01T00:00:00Z,fee,out:fee,,,BTC,0.01,,';
    await upload([withdrawal + ',,,', independent]);
    await upload([withdrawal + ',,,']);
    expect(await ids()).toContain(feeId);
  });

  it('pages, counts and exports inclusive local year ranges without leaking earlier sources', async () => {
    const owner = await newUser();
    await importCsv(
      owner,
      [
        'timestamp,type,id,received_asset,received_quantity',
        '2024-12-31T14:59:59.999Z,income,earlier,BTC,1',
        '2024-12-31T15:00:00Z,income,first,BTC,2',
        '2025-01-01T07:59:59.999Z,income,westprior,BTC,3',
        '2025-01-01T08:00:00Z,income,westfirst,BTC,4',
        '2025-12-31T15:00:00Z,income,after,BTC,5',
        '2026-01-01T08:00:00Z,income,newyear,BTC,6',
        '2025-09-01T00:00:00Z,income,other,ETH,7',
      ].join('\n'),
      'town',
    );
    const base = '/v1/users/' + owner;
    const year = 'fromYear=2025&throughYear=2025&asset=BTC&timeZone=';
    const tokyo = year + 'Asia%2FTokyo';
    const list = async (q: string) => {
      const response = await call('GET', base + '/events?includeTotal=true&' + q);
      expect(response.headers.get('X-Svdt-From-Year-Filter')).toBe('applied');
      return EventPageSchema.parse(await response.json());
    };
    const first = await list(tokyo + '&limit=1');
    expect(first).toMatchObject({ total: 3, data: [{ id: 'canonical:town:first' }] });
    const rest = await list(tokyo + '&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(rest).toMatchObject({
      total: 3,
      nextCursor: null,
      data: [{ id: 'canonical:town:westprior' }, { id: 'canonical:town:westfirst' }],
    });
    expect(
      await list(tokyo + '&eventId=canonical:town:earlier&includeSourceRows=true'),
    ).toMatchObject({ total: 0, data: [] });
    expect(await list(year + 'America%2FLos_Angeles')).toMatchObject({
      total: 2,
      data: [{ id: 'canonical:town:westfirst' }, { id: 'canonical:town:after' }],
    });
    const selection = base + '/ledger-export/selection?';
    const json = await call('GET', selection + tokyo);
    expect(json.headers.get('X-Svdt-From-Year-Filter')).toBe('applied');
    expect(await json.json()).toMatchObject({
      filters: { fromYear: '2025', throughYear: '2025', timeZone: 'Asia/Tokyo', asset: 'BTC' },
      events: [...first.data, ...rest.data].map(({ id }) => ({ id })),
    });
    const csv = await call(
      'GET',
      selection + tokyo.replace('throughYear=2025', 'throughYear=2026') + '&format=csv',
    );
    expect(csv.headers.get('X-Svdt-From-Year-Filter')).toBe('applied');
    const text = await csv.text();
    expect(parseCsvRecords(text)).toHaveLength(6);
    expect(text).toContain('canonical:town:newyear');
    expect(text).not.toContain('canonical:town:earlier');
    expect((await call('GET', selection + tokyo, { key: keyB })).status).toBe(404);
    expect((await call('GET', base + '/ledger-export?fromYear=2025')).status).toBe(400);
    for (const path of [base + '/events?', selection]) {
      for (const query of [
        'fromYear=2025&asset=BTC',
        tokyo + '&fromYear=2024',
        tokyo.replace('fromYear=2025', 'fromYear=2026'),
        tokyo.replace('fromYear=2025', 'fromYear='),
      ]) {
        expect((await call('GET', path + query)).status).toBe(400);
      }
    }
  });

  it('includes previous years and ends at the next local midnight on all ledger paths', async () => {
    const owner = await newUser();
    const base = '/v1/users/' + owner;
    const csv = [
      'timestamp,type,id,received_asset,received_quantity',
      '2019-03-01T00:00:00Z,income,prior,BTC,1',
      '2025-12-31T14:59:59.999Z,income,last,BTC,1',
      '2025-12-31T15:00:00Z,income,midnight,BTC,1',
      '2026-01-01T07:59:59.999Z,income,west,BTC,1',
      '2026-01-01T08:00:00Z,income,late,BTC,1',
      '2025-12-31T14:30:00Z,income,other,ETH,1',
    ].join('\n');
    await importCsv(owner, csv, 'desk');
    const period = 'throughYear=2025&timeZone=Asia%2FTokyo';
    const events = async (query: string) => {
      const res = await call('GET', base + '/events?includeTotal=true&asset=BTC&' + query);
      expect(res.headers.get('X-Svdt-Through-Year-Filter')).toBe('applied');
      return EventPageSchema.parse(await res.json());
    };
    const first = await events(period + '&limit=1');
    expect(first).toMatchObject({ total: 2, data: [{ id: 'canonical:desk:prior' }] });
    const next = await events(period + '&limit=1&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(next).toMatchObject({
      total: 2,
      data: [{ id: 'canonical:desk:last' }],
      nextCursor: null,
    });
    expect((await events('throughYear=2025&timeZone=America%2FLos_Angeles')).total).toBe(4);
    expect(
      (await events(period + '&eventId=canonical:desk:midnight&includeSourceRows=true')).data,
    ).toEqual([]);
    const selection = base + '/ledger-export/selection?';
    const json = await call('GET', selection + period + '&asset=BTC');
    expect(json.headers.get('X-Svdt-Through-Year-Filter')).toBe('applied');
    expect(await json.json()).toMatchObject({
      filters: { throughYear: '2025', timeZone: 'Asia/Tokyo', asset: 'BTC' },
      events: [{ id: 'canonical:desk:prior' }, { id: 'canonical:desk:last' }],
    });
    const download = await call('GET', selection + period + '&format=csv');
    expect(download.headers.get('X-Svdt-Through-Year-Filter')).toBe('applied');
    expect(parseCsvRecords(await download.text())).toHaveLength(4);
    expect((await call('GET', base + '/ledger-export?' + period)).status).toBe(400);
    expect((await call('GET', selection + period, { key: keyB })).status).toBe(404);
    for (const path of [base + '/events?', selection]) {
      for (const invalid of [
        'throughYear=2025',
        'timeZone=UTC',
        'throughYear=2025&timeZone=Invalid/Zone',
        'throughYear=2e3&timeZone=UTC',
        period + '&throughYear=2024',
        period + '&timeZone=UTC',
      ]) {
        expect((await call('GET', path + 'asset=BTC&' + invalid)).status).toBe(400);
      }
    }
  });

  it('exposes original file checksums only in an explicit, private receipt lookup', async () => {
    const owner = await newUser();
    const base = '/v1/users/' + owner;
    const bytes = '\uFEFF' + CSV.replaceAll('\n', '\r\n');
    const saved = ImportSchema.parse(await (await importCsv(owner, bytes)).json());
    const other = await newUser();
    await importCsv(other);
    const query = '/imports?includeChecksums=true';
    const result = await call('GET', base + query);
    expect(result.headers.get('Cache-Control')).toBe('private, no-store');
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(await result.json()).toMatchObject({ data: [{ id: saved.importId, sha256: digest }] });
    for (const suffix of ['/imports', '/imports?includeChecksums=false', '/ledger-export']) {
      const response = await call('GET', base + suffix);
      expect(response.status).toBe(200);
      expect(await response.text()).not.toContain(digest);
    }
    const foreign = await call('GET', '/v1/users/' + other + query);
    expect(await foreign.text()).not.toContain(digest);
    expect((await call('GET', base + query, { key: keyB })).status).toBe(404);
    for (const flag of ['1', 'true&includeChecksums=false'])
      expect((await call('GET', base + '/imports?includeChecksums=' + flag)).status).toBe(400);
  });

  it('tracks current receipt ownership through corrections, pages, source reads and exports', async () => {
    const owner = await newUser();
    const other = await newUser();
    const base = '/v1/users/' + owner;
    const { importId } = ImportSchema.parse(await (await importCsv(owner)).json());
    await importCsv(other);
    const correction = CSV.split('\n').slice(0, 2).join('\n').replace('1000', '1001');
    const revised = ImportSchema.parse(await (await importCsv(owner, correction)).json());
    const query = '?importId=' + importId;
    const page = async (suffix = '') => {
      const res = await call('GET', base + '/events' + query + '&includeTotal=true' + suffix);
      expect(res.headers.get('X-Svdt-Import-Filter')).toBe('applied');
      return EventPageSchema.parse(await res.json());
    };
    const first = await page('&limit=1');
    expect(first.total).toBe(2);
    expect(first.data.map((row) => row.id)).toEqual(['canonical:coinbase:t2']);
    const next = await page('&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(next.total).toBe(2);
    expect(next.data.map((row) => row.id)).toEqual(['canonical:coinbase:t3']);
    expect(next.nextCursor).toBeNull();
    expect((await page('&eventId=canonical:coinbase:t1&includeSourceRows=true')).data).toEqual([]);
    expect((await page('&account=coinbase&kind=trade&asset=BTC')).total).toBe(1);
    const selection = '/ledger-export/selection';
    const json = await call('GET', base + selection + '?importId=' + importId.toUpperCase());
    expect(json.headers.get('X-Svdt-Import-Filter')).toBe('applied');
    expect(await json.json()).toMatchObject({
      filters: { importId },
      events: [
        { id: 'canonical:coinbase:t2', importId },
        { id: 'canonical:coinbase:t3', importId },
      ],
    });
    const csv = await call(
      'GET',
      base + selection + '?importId=' + revised.importId + '&format=csv',
    );
    expect(csv.headers.get('X-Svdt-Import-Filter')).toBe('applied');
    const text = await csv.text();
    expect(parseCsvRecords(text)).toHaveLength(2);
    expect(text).toContain('canonical:coinbase:t1');
    expect((await call('GET', base + '/ledger-export' + query)).status).toBe(400);
    for (const path of [selection, '/events']) {
      const foreign = await call('GET', '/v1/users/' + other + path + query);
      expect(await foreign.json()).toMatchObject(
        path === selection ? { events: [] } : { data: [] },
      );
      expect((await call('GET', base + path + query, { key: keyB })).status).toBe(404);
      for (const invalid of ['', 'bad', importId + '&importId=' + revised.importId])
        expect((await call('GET', base + path + '?importId=' + invalid)).status).toBe(400);
    }
  });

  it('exports one exact active event without widening the user or list scope', async () => {
    const owner = await newUser();
    const prefix = '/v1/users/' + owner + '/ledger-export';
    const csv = [
      'timestamp,type,id,received_asset,received_quantity',
      '2025-01-01T00:00:00Z,deposit,a,BTC,1',
      '2025-01-01T00:00:00Z,deposit,aa,BTC,2',
    ].join('\n');
    await importCsv(owner, csv, 'desk');
    const eventId = 'canonical:desk:a';
    const query = '?' + new URLSearchParams({ eventId });
    const url = prefix + '/selection' + query;
    const result = await call('GET', url);
    expect(result.headers.get('X-Svdt-Event-Filter')).toBe('applied');
    const data = z
      .object({ filters: z.object({ eventId: z.string() }), events: LedgerExport.shape.events })
      .parse(await result.json());
    expect(data.filters).toEqual({ eventId });
    expect(data.events.map((r) => r.id)).toEqual([eventId]);
    const file = await call('GET', url + '&account=desk&asset=BTC&format=csv');
    expect(file.headers.get('X-Svdt-Event-Filter')).toBe('applied');
    expect(parseCsvRecords(await file.text())).toHaveLength(2);
    for (const extra of [
      'x',
      '&account=other',
      '&wallet=other',
      '&asset=ETH',
      '&kind=income',
      '&throughYear=2024&timeZone=UTC',
    ]) {
      expect(await (await call('GET', url + extra)).json()).toMatchObject({ events: [] });
    }
    expect((await call('GET', url, { key: keyB })).status).toBe(404);
    expect((await call('GET', prefix + query)).status).toBe(400);
    for (const invalid of ['', '%20', '%00', 'one&eventId=two']) {
      expect(
        (await call('GET', prefix + '/selection?account=desk&eventId=' + invalid)).status,
      ).toBe(400);
    }
  });

  it('matches an exact asset across legs and fees once, before pagination and export', async () => {
    const owner = await newUser();
    const base = '/v1/users/' + owner;
    const header =
      'timestamp,type,id,account,to_account,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity';
    const rows = [
      'trade,a,desk,,USD,12,BTC,1,BTC,0.01',
      'trade,b,desk,,BTC,1,ETH,2,,',
      'transfer,c,other,desk,BTC,1,,,,',
      'transfer,d,desk,other,ETH,2,,,BTC,0.02',
      'fee,e,other,,,,,,BTC,0.03',
      'income,f,desk,,,,WBTC,2,,',
      'deposit,g,desk,,,,BTC,2,,',
      'withdrawal,h,desk,,BTC,1,,,,',
      'trade,i,desk,,ETH,1,USD,12,BTC,0.01',
    ];
    const csv = [header, ...rows.map((row) => '2025-01-02T00:00:00Z,' + row)].join('\n');
    await importCsv(owner, csv, 'combined');
    await importCsv(await newUser(), csv, 'combined');
    const page = async (query: string) => {
      const res = await call('GET', base + '/events?includeTotal=true&asset=' + query);
      expect(res.headers.get('X-Svdt-Asset-Filter')).toBe('applied');
      return EventPageSchema.parse(await res.json());
    };
    const first = await page('BTC&limit=3');
    expect(first.total).toBe(8);
    const second = await page('BTC&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(second.total).toBe(8);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.data, ...second.data].map((row) => row.id);
    expect(ids).toEqual([...'abcdeghi'].map((id) => 'canonical:combined:' + id));
    expect((await page('btc')).total).toBe(0);
    expect((await page('fiat%3AUSD')).total).toBe(2);
    expect((await page('BTC&eventId=canonical:combined:f&includeSourceRows=true')).data).toEqual(
      [],
    );
    expect((await page('BTC&account=combined&wallet=desk&kind=transfer')).total).toBe(2);
    const url = base + '/ledger-export/selection?asset=BTC';
    const json = await call('GET', url);
    expect(json.headers.get('X-Svdt-Asset-Filter')).toBe('applied');
    const selection = z
      .object({ filters: z.object({ asset: z.string() }), events: LedgerExport.shape.events })
      .parse(await json.json());
    expect(selection.filters).toEqual({ asset: 'BTC' });
    expect(selection.events.map((e) => e.id)).toEqual(ids);
    const download = await call('GET', url + '&format=csv&kind=transfer&wallet=desk');
    expect(download.headers.get('X-Svdt-Asset-Filter')).toBe('applied');
    expect(parseCsvRecords(await download.text())).toHaveLength(3);
    expect((await call('GET', base + '/ledger-export?asset=BTC')).status).toBe(400);
    expect((await call('GET', url, { key: keyB })).status).toBe(404);
    for (const path of ['/ledger-export/selection', '/events']) {
      for (const invalid of ['%20', '%00', 'BTC&asset=ETH']) {
        expect((await call('GET', base + path + '?asset=' + invalid)).status).toBe(400);
      }
    }
  });

  it('filters normalized wallet history across import sources and both ends of a transfer', async () => {
    const owner = await newUser();
    const prefix = '/v1/users/' + owner;
    const header =
      'timestamp,type,id,account,to_account,sent_asset,sent_quantity,received_asset,received_quantity';
    const at = '2025-01-01T12:00:00Z,';
    await importCsv(
      owner,
      [
        header,
        at + 'income,a,A & B,,,,ETH,1',
        at + 'income,b,other,,,,ETH,2',
        at + 'transfer,c,other,A & B,ETH,1,,',
      ].join('\n'),
      'combined',
    );
    await importCsv(
      owner,
      [header, at + 'transfer,d,A & B,other,ETH,1,,', at + 'transfer,e,A & B,A & B,ETH,1,,'].join(
        '\n',
      ),
      'archive',
    );
    const query = 'wallet=A+%26+B';
    const events = async (extra: string) =>
      EventPageSchema.parse(
        await (
          await call('GET', prefix + '/events?' + query + '&includeTotal=true' + extra)
        ).json(),
      );
    const first = await events('&limit=2');
    expect(first.total).toBe(4);
    const next = await events('&limit=2&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(next.nextCursor).toBeNull();
    const ids = (rows: { id: string }[]) => rows.map((e) => e.id).sort();
    expect(ids([...first.data, ...next.data])).toEqual([
      'canonical:archive:d',
      'canonical:archive:e',
      'canonical:combined:a',
      'canonical:combined:c',
    ]);
    expect((await events('&account=combined&kind=transfer')).data).toMatchObject([
      { id: 'canonical:combined:c' },
    ]);
    expect((await events('&eventId=canonical:combined:b')).data).toEqual([]);
    const selected = await call('GET', prefix + '/ledger-export/selection?' + query);
    expect(selected.status).toBe(200);
    const result = z
      .object({ filters: z.object({ wallet: z.string() }), events: LedgerExport.shape.events })
      .parse(await selected.json());
    expect(result.filters).toEqual({ wallet: 'A & B' });
    expect(ids(result.events)).toEqual(ids([...first.data, ...next.data]));
    expect((await call('GET', prefix + '/ledger-export?' + query)).status).toBe(400);
  });

  it('returns the full filtered count with each event page when requested', async () => {
    const owner = await newUser();
    const header = 'timestamp,type,id,sent_asset,sent_quantity,received_asset,received_quantity';
    const income = (id: string) => `2025-01-01T00:00:00Z,income,${id},,,BTC,1`;
    await importCsv(
      owner,
      [header, income('a'), income('b'), '2025-01-01T00:00:00Z,withdrawal,c,BTC,1,,'].join('\n'),
      'wallet',
    );
    await importCsv(owner, [header, income('other')].join('\n'), 'second');
    const path = '/v1/users/' + owner + '/events?account=wallet&kind=income&limit=1';
    const read = async (query: string) =>
      EventPageSchema.parse(await (await call('GET', path + query)).json());
    expect(await read('')).not.toHaveProperty('total');
    expect(await read('&includeTotal=false')).not.toHaveProperty('total');
    const first = await read('&includeTotal=true');
    expect(first).toMatchObject({ total: 2, data: [{ id: 'canonical:wallet:a' }] });
    expect(first.nextCursor).toBeTypeOf('string');
    const last = await read('&includeTotal=true&cursor=' + encodeURIComponent(first.nextCursor!));
    expect(last).toMatchObject({
      total: 2,
      nextCursor: null,
      data: [{ id: 'canonical:wallet:b' }],
    });
    expect(await read('&includeTotal=true&eventId=canonical:wallet:a')).toMatchObject({ total: 1 });
    expect(await read('&includeTotal=true&eventId=canonical:second:other')).toMatchObject({
      total: 0,
      data: [],
    });
  });

  it('counts current ledger events and source accounts across retries, corrections and years', async () => {
    const owner = await newUser();
    const path = '/v1/users/' + owner + '/ledger-summary';
    const summary = async () => {
      const response = await call('GET', path);
      expect(response.status).toBe(200);
      return response.json();
    };
    expect((await call('GET', path, { key: null })).status).toBe(401);
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
    expect(await summary()).toEqual({ eventCount: 0, sourceAccountCount: 0 });
    const header = 'timestamp,type,id,sent_asset,sent_quantity,fee_asset,fee_quantity';
    const row = '2024-01-01T00:00:00Z,withdrawal,out,ETH,1,';
    const upload = (fee: string) => importCsv(owner, [header, row + fee].join('\n'), 'wallet');
    await upload('BTC,0.001');
    await upload('BTC,0.001');
    expect(await summary()).toEqual({ eventCount: 2, sourceAccountCount: 1 });
    await upload(',');
    await importCsv(
      owner,
      'timestamp,type,id,received_asset,received_quantity,account\n2025-01-01T00:00:00Z,income,paid,BTC,1,wallet',
      'exchange',
    );
    await importCsv(owner, header + '\n' + row + 'BTC,-1', 'rejected');
    expect(await summary()).toEqual({ eventCount: 2, sourceAccountCount: 2 });
  });

  it('counts a fee once when a withdrawal is corrected to a transfer', async () => {
    const owner = await newUser();
    const header =
      'timestamp,type,id,sent_asset,sent_quantity,to_account,fee_asset,fee_quantity,fee_value,fee_value_currency';
    const upload = (row: string) =>
      importCsv(owner, header + '\n2025-02-01T00:00:00Z,' + row, 'wallet');
    const original = await upload('withdrawal,move,ETH,1,,BTC,0.0001,7.25,USD');
    expect(ImportSchema.parse(await original.json()).upserted).toBe(2);
    for (const row of ['ignore,move,,,,,,,', 'transfer,move,ETH,1,,BTC,0.0001,3,USD']) {
      const skipped = await upload(row);
      expect(ImportSchema.parse(await skipped.json()).upserted).toBe(0);
    }
    const prefix = '/v1/users/' + owner;
    const ledger = async () =>
      LedgerExport.parse(await (await call('GET', prefix + '/ledger-export')).json());
    expect((await ledger()).events).toHaveLength(2);
    const corrected = await upload('transfer,move,ETH,1,cold,BTC,0.0001,3,USD');
    expect(ImportSchema.parse(await corrected.json())).toMatchObject({ upserted: 1, warnings: [] });
    expect((await ledger()).events).toMatchObject([
      {
        id: 'canonical:wallet:move',
        event: {
          kind: 'transfer',
          toAccountId: 'cold',
          fee: { asset: 'BTC', quantity: '0.0001', value: { amount: '3', currency: 'USD' } },
        },
      },
    ]);
    const report = CalculationSchema.parse(
      await (
        await call('POST', prefix + '/calculations', {
          json: { jurisdiction: 'us', taxYear: 2025 },
        })
      ).json(),
    );
    expect(report.disposals.filter((d) => d.kind === 'fee')).toMatchObject([{ proceeds: '3' }]);
  });

  it('opens the original Kraken reward row from a saved income figure after a corrected import', async () => {
    const owner = await newUser();
    const header = 'txid,refid,time,type,asset,amount,fee';
    const reward = ['S1', 'R', '2025-01-10 10:00:00', 'staking', 'ETH', '0.1', '0'];
    const sibling = 'S2,R,2025-01-11 10:00:00,staking,ETH,0.2,0';
    const upload = (...rows: string[]) =>
      importCsv(owner, ['"export\rnotes"', header, ...rows].join('\r\n'), 'exchange');
    const original = await upload(reward.join(','), sibling);
    expect(original.status).toBe(201);
    const { importId } = ImportSchema.parse(await original.json());

    const path = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const report = await (await call('POST', path, { json: settings })).json();
    const reportId = verifyReport(report).provenance.reportId;
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const figure = FigureExplanation.parse(
      await (await call('GET', path + '/' + reportId + '/explain?path=/income/0/quantity')).json(),
    );
    const source = figure.sourceTransactions.find((row) => row.eventId === 'kraken:exchange:S1')!;
    const correctedReward = [...reward.slice(0, 5), '0.15', '0'];
    expect((await upload(sibling, correctedReward.join(','))).status).toBe(201);

    const saved = await call('GET', source.archivedSourceHref!);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      importId,
      sourceRows: { rows: [{ line: 4, fields: reward }] },
    });
    const siblingFigure = FigureExplanation.parse(
      await (await call('GET', path + '/' + reportId + '/explain?path=/income/1/quantity')).json(),
    );
    const siblingSource = siblingFigure.sourceTransactions.find(
      (row) => row.eventId === 'kraken:exchange:S2',
    )!;
    const savedSibling = await call('GET', siblingSource.archivedSourceHref!);
    expect(savedSibling.status).toBe(200);
    expect(await savedSibling.json()).toMatchObject({
      importId,
      sourceRows: { rows: [{ line: 5, fields: sibling.split(',') }] },
    });

    const current = await call('GET', source.currentLedgerHref);
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({
      data: [{ id: source.eventId, sourceRows: { rows: [{ line: 5, fields: correctedReward }] } }],
    });
  });

  it('counts saved decisions for each source of a figure without revealing notes or later edits', async () => {
    const owner = await newUser();
    const root = '/v1/users/' + owner;
    const send = 'canonical:first:send';
    const receive = 'canonical:second:receive';
    const transfer = 'transfer:' + send + '>' + receive;
    await importCsv(
      owner,
      `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id
2024-01-01T12:00:00Z,trade,USD,100,BTC,1,buy
2025-01-02T12:00:00Z,withdrawal,BTC,1,,,send`,
      'first',
    );
    const correct = async (eventId: string) => {
      const r = await call('POST', root + '/overrides', {
        json: {
          eventId,
          note: 'Private reviewer note',
          action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '100' },
        },
      });
      return OverrideSchema.parse(await r.json());
    };
    await correct(send);
    await importCsv(
      owner,
      `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id
2025-01-02T13:00:00Z,deposit,,,BTC,1,receive
2025-01-03T12:00:00Z,trade,BTC,0.25,USD,45,sale`,
      'second',
    );
    const edit = await correct(transfer);
    const undo = await call('POST', root + '/overrides', {
      json: { eventId: transfer, action: { type: 'revoke', overrideId: edit.id } },
    });
    OverrideSchema.parse(await undo.json());
    const path = root + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const result = await (await call('POST', path, { json: settings })).json();
    const reportId = verifyReport(result).provenance.reportId;
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    await correct('canonical:second:sale');
    const url = path + '/' + reportId + '/explain?path=/summary/form8949/0/proceeds';
    expect((await call('GET', url, { key: keyB })).status).toBe(404);
    const response = await call('GET', url);
    expect(response.status).toBe(200);
    const raw = await response.text();
    expect(raw).not.toContain('Private reviewer note');
    expect(raw).not.toContain(edit.id);
    const { sourceTransactions } = FigureExplanation.parse(JSON.parse(raw));
    expect(
      Object.fromEntries(sourceTransactions.map((row) => [row.eventId, row.correctionCount])),
    ).toStrictEqual({
      [send]: 3,
      [receive]: 2,
      'canonical:first:buy': undefined,
      'canonical:second:sale': undefined,
    });
  });

  it('explains archived form amounts with the original disposal, lot chain, ledger rows and rules', async () => {
    const owner = await newUser();
    await importCsv(
      owner,
      `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id
2024-01-01T12:00:00Z,trade,USD,100,BTC,1,buy
2025-01-02T12:00:00Z,withdrawal,BTC,1,,,send`,
      'first',
    );
    await importCsv(
      owner,
      `timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id
2025-01-02T13:00:00Z,deposit,,,BTC,1,receive
2025-01-03T12:00:00Z,trade,BTC,0.25,USD,45.123456789012345678,sale`,
      'second',
    );
    const path = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const calculated = await (await call('POST', path, { json: settings })).json();
    const reportId = verifyReport(calculated).provenance.reportId;
    expect(
      (await call('POST', path, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const at = (pointer: string) =>
      path + '/' + reportId + '/explain?' + new URLSearchParams({ path: pointer });
    const pointer = '/summary/form8949/0/proceeds';
    const response = await call('GET', at(pointer));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const evidence = FigureExplanation.parse(await response.json());
    expect(evidence).toMatchObject({
      path: pointer,
      reportId,
      value: '45.12',
      unit: 'USD',
      row: { proceeds: '45.12' },
      disposal: { proceeds: '45.123456789012345678', eventId: 'canonical:second:sale' },
      lotHistory: {
        status: 'recorded',
        lots: [{ eventId: 'canonical:first:buy' }, { origin: 'transfer' }],
      },
      transferMatches: [
        { withdrawalId: 'canonical:first:send', depositId: 'canonical:second:receive' },
      ],
    });
    expect(evidence.rules).toContainEqual(
      expect.objectContaining({ id: 'us.rounding', citation: expect.any(Object) }),
    );
    expect(
      evidence.rules.some(
        (rule) => rule.citation?.source && rule.citation.reviewStatus === 'draft',
      ),
    ).toBe(true);
    expect(evidence.sourceTransactions.map((s) => s.eventId).sort()).toEqual([
      'canonical:first:buy',
      'canonical:first:send',
      'canonical:second:receive',
      'canonical:second:sale',
    ]);
    for (const source of evidence.sourceTransactions) {
      expect(source.archivedSourceHref).toBeTruthy();
      const saved = await call('GET', source.archivedSourceHref!);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({
        eventId: source.eventId,
        sourceRows: { rows: [{ line: expect.any(Number) }] },
      });
      const result = await call('GET', source.currentLedgerHref);
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({
        data: [{ id: source.eventId, sourceRows: { rows: [{ line: expect.any(Number) }] } }],
      });
    }
    for (const [figure, value, unit] of [
      ['/disposals/0/proceeds', '45.123456789012345678', 'USD'],
      ['/lots/0/quantity', '1', 'BTC'],
      ['/lots/1/yearEnd/quantity', '0.75', 'BTC'],
      ['/lots/1/yearEnd/costBasis', '75', 'USD'],
    ]) {
      const r = await call('GET', at(figure!));
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ path: figure, value, unit });
    }
    const balance = at('/lots/1/yearEnd/quantity');
    const closing = FigureExplanation.parse(await (await call('GET', balance)).json());
    expect(closing.row).toMatchObject({
      quantity: '1',
      yearEnd: { quantity: '0.75', costBasis: '75' },
    });
    expect(closing.sourceTransactions.map((row) => row.eventId).sort()).toEqual([
      'canonical:first:buy',
      'canonical:first:send',
      'canonical:second:receive',
      'canonical:second:sale',
    ]);
    expect(closing.sourceTransactions.every((row) => row.archivedSourceHref)).toBe(true);
    expect((await call('GET', balance, { key: keyB })).status).toBe(404);
    expect((await call('GET', at('/lots/0/yearEnd/quantity'))).status).toBe(404);
    for (const invalid of [
      '/income/0/yearEnd/quantity',
      '/lots/1/yearEnd/gain',
      '/lots/01/yearEnd/costBasis',
      '/lots/1/yearEnd/yearEnd/quantity',
    ]) {
      expect((await call('GET', at(invalid))).status).toBe(400);
    }
    expect((await call('GET', at('/disposals/500/gain'))).status).toBe(404);
    expect((await call('GET', at('/summary/form8949/0/sellingCosts'))).status).toBe(400);
    expect((await call('GET', at('/income/00/value'))).status).toBe(400);
    expect((await call('GET', at(pointer), { key: null })).status).toBe(401);
    expect((await call('GET', at(pointer), { key: keyB })).status).toBe(404);
    expect((await call('GET', at(pointer).replace(owner, await newUser()))).status).toBe(404);
    await importCsv(owner, CSV, 'later');
    expect(await (await call('GET', at(pointer))).json()).toEqual(evidence);
    expect(await (await call('GET', balance)).json()).toEqual(closing);
  });

  it('traces partial uses across years without mixing the two sides of a split lot', async () => {
    const owner = await newUser();
    const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
    await importCsv(
      owner,
      [
        header,
        '2024-01-02T10:00:00Z,trade,USD,10.01,BTC,4,buy',
        '2024-02-02T10:00:00Z,trade,BTC,1,USD,12,prior',
        '2024-03-02T10:00:00Z,withdrawal,BTC,2,,,move',
        '2025-04-02T10:00:00Z,trade,BTC,0.5,USD,10,local',
        '2026-05-02T10:00:00Z,trade,BTC,0.25,USD,9,future',
      ].join('\n'),
      'a',
    );
    await importCsv(
      owner,
      [
        header,
        '2024-03-02T11:00:00Z,deposit,,,BTC,2,arrive',
        '2025-01-02T10:00:00Z,trade,BTC,0.25,USD,10,remote',
      ].join('\n'),
      'b',
    );
    const result = await (await requestReport(owner)).json();
    const reportId = verifyReport(result).provenance.reportId;
    expect((await requestReport(owner, { archiveReportId: reportId })).status).toBe(200);
    const explain = async (path: string) =>
      FigureExplanation.parse(
        await (
          await call(
            'GET',
            '/v1/users/' +
              owner +
              '/calculations/' +
              reportId +
              '/explain?' +
              new URLSearchParams({ path }),
          )
        ).json(),
      );
    const original = await explain('/lots/0/quantity');
    expect(original.sourceTransactions.map((r) => r.eventId)).toEqual(['canonical:a:buy']);
    const source = await explain('/lots/0/yearEnd/costBasis');
    expect(source.value).toBe('1.25125');
    expect(source.sourceTransactions.map((r) => r.eventId).sort()).toEqual([
      'canonical:a:buy',
      'canonical:a:local',
      'canonical:a:move',
      'canonical:a:prior',
      'canonical:b:arrive',
    ]);
    const prior = source.sourceTransactions.find((r) => r.eventId === 'canonical:a:prior')!;
    const evidence = { reportId, eventId: prior.eventId, figure: source };
    expect(checkFigureEvidence(evidence, result)).toMatchObject({ value: '1.25125', unit: 'USD' });
    expect(() =>
      checkFigureEvidence({ ...evidence, eventId: 'canonical:b:remote' }, result),
    ).toThrow(/support/);
    expect((await call('GET', prior.archivedSourceHref!, { key: keyB })).status).toBe(404);
    expect(await (await call('GET', prior.archivedSourceHref!)).json()).toMatchObject({
      eventId: prior.eventId,
      sourceRows: { rows: [{ line: 3 }] },
    });
    const child = await explain('/lots/1/yearEnd/quantity');
    expect(child.value).toBe('1.75');
    expect(child.sourceTransactions.map((r) => r.eventId).sort()).toEqual([
      'canonical:a:buy',
      'canonical:a:move',
      'canonical:b:arrive',
      'canonical:b:remote',
    ]);
    expect(child.row).toMatchObject({
      yearEnd: {
        reductions: [
          {
            eventId: 'canonical:b:remote',
            kind: 'sale',
            remainingQuantity: '1.75',
            remainingCostBasis: '4.379375',
          },
        ],
      },
    });
  });

  it('traces a Form 8949 part total through every contributing rounded line', async () => {
    const owner = await newUser();
    const header = 'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id';
    await importCsv(
      owner,
      [
        header,
        '2023-01-02T12:00:00Z,trade,USD,51,BTC,51,buy',
        ...Array.from(
          { length: 51 },
          (_, i) => '2025-03-03T12:00:00Z,trade,BTC,1,USD,1.014,sale' + i,
        ),
      ].join('\n'),
      'long',
    );
    await importCsv(
      owner,
      [
        header,
        '2025-01-02T12:00:00Z,trade,USD,1,ETH,1,buy',
        '2025-02-01T12:00:00Z,trade,ETH,1,USD,0.7,sale',
      ].join('\n'),
      'short',
    );
    const base = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const report = await (await call('POST', base, { json: settings })).json();
    const { reportId } = verifyReport(report).provenance;
    expect(
      (await call('POST', base, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const at = (path: string, offset?: string) =>
      base +
      '/' +
      reportId +
      '/explain?' +
      new URLSearchParams({ path, ...(offset && { offset }) });
    const path = '/summary/form8949Totals/partII/gain';
    const first = FormTotalExplanation.parse(await (await call('GET', at(path))).json());
    expect(first).toMatchObject({
      path,
      part: 'II',
      unit: 'USD',
      value: '0.51',
      lineSum: '0.51',
      matchesRecordedLines: true,
      totalLines: 51,
      nextOffset: 50,
    });
    expect(first.lines.length).toBe(50);
    expect(first.lines[0]?.date).toBe('2025-03-03');
    const last = FormTotalExplanation.parse(await (await call('GET', at(path, '50'))).json());
    expect(last).toMatchObject({
      value: '0.51',
      lineSum: '0.51',
      offset: 50,
      nextOffset: null,
      jurisdiction: 'us',
      taxYear: 2025,
      timeZone: 'America/New_York',
      lines: [{ value: '0.01', date: '2025-03-03' }],
    });
    const all = [...first.lines, ...last.lines];
    expect(new Set(all.map((x) => x.path)).size).toBe(51);
    for (const line of [all[0]!, all[50]!]) {
      const source = FigureExplanation.parse(await (await call('GET', at(line.path))).json());
      expect(source).toMatchObject({
        value: line.value,
        disposal: { id: line.disposalId, gain: '0.014' },
      });
    }
    expect(
      await (await call('GET', at('/summary/form8949Totals/partI/gain'))).json(),
    ).toMatchObject({ part: 'I', totalLines: 1, value: '-0.3', lineSum: '-0.3' });
    expect((await call('GET', at(path, '-1'))).status).toBe(400);
    expect((await call('GET', at('/disposals/0/gain', '1'))).status).toBe(400);
    expect((await call('GET', at(path), { key: keyB })).status).toBe(404);
    expect((await call('GET', at('/summary/form8949Totals/partIII/gain'))).status).toBe(400);
  });

  it('identifies the saved valuation inputs for each amount without repricing archived rows', async () => {
    const original = JSON.parse(
      await readFile(new URL('./fixtures/us-2025-calculation.json', import.meta.url), 'utf8'),
    );
    const { provenance, ...payload } = original;
    const explain = (path: string) => {
      const manifest = {
        format: provenance.format,
        inputs: provenance.inputs,
        outputHash: digest(payload),
      };
      const reportId = digest(manifest);
      return FigureExplanation.parse(
        explainSavedFigure(
          { ...payload, provenance: { ...manifest, reportId } },
          reportId,
          'user',
          path,
          null,
        ),
      );
    };
    const sale = payload.disposals[0];
    const gross = { field: 'proceeds', amount: '900', source: sale.proceedsSource };
    const fee = { field: 'sellingCosts', amount: '0', source: null };
    expect(explain('/disposals/0/proceeds').valuationInputs).toEqual([gross]);
    expect(explain('/disposals/0/sellingCosts').valuationInputs).toEqual([fee]);
    expect(explain('/disposals/0/gain').valuationInputs).toEqual([gross, fee]);
    for (const path of [
      '/disposals/0/quantity',
      '/disposals/0/costBasis',
      '/summary/form8949/0/costBasis',
    ])
      expect(explain(path).valuationInputs).toBeUndefined();
    sale.sellingCosts = '0.004';
    sale.sellingCostsSource = {
      kind: 'trade_implied',
      from: {
        kind: 'unit_price_override',
        asset: 'BTC',
        unitPrice: '0.00000034',
        overrideId: 'fee-quote',
      },
    };
    for (const field of ['gain', 'proceeds']) {
      const result = explain('/summary/form8949/0/' + field);
      expect(result.value).toBe(payload.summary.form8949[0][field]);
      expect(result.valuationInputs).toEqual([
        gross,
        { ...fee, amount: '0.004', source: sale.sellingCostsSource },
      ]);
    }
    for (const source of [
      undefined,
      { kind: 'non_taxable' },
      { kind: 'trade_implied', from: {} },
      {
        kind: 'price_quote',
        asset: 'BTC',
        quote: {
          asset: 'BTC',
          currency: 'JPY',
          timestamp: '2025-05-01T00:00:00Z',
          source: 'feed',
          unitPrice: '5',
        },
      },
    ]) {
      if (source) sale.proceedsSource = source;
      else delete sale.proceedsSource;
      expect(explain('/disposals/0/proceeds').valuationInputs).toEqual([
        { ...gross, source: null },
      ]);
    }
    payload.disposals.push({ ...sale });
    expect(explain('/summary/form8949/0/proceeds').valuationInputs).toBeUndefined();
    payload.disposals = [];
    expect(explain('/summary/form8949/0/proceeds').valuationInputs).toBeUndefined();
  });

  it('shows a saved total mismatch and distinguishes an empty part from missing evidence', async () => {
    const original = JSON.parse(
      await readFile(
        new URL('./fixtures/us-2025-calculation-v0.4.0.json', import.meta.url),
        'utf8',
      ),
    );
    const { provenance, ...payload } = original;
    const path = '/summary/form8949Totals/partI/gain';
    expect(explainSavedFigure(original, provenance.reportId, 'user', path, null)).toMatchObject({
      matchesRecordedLines: true,
    });
    expect(
      explainSavedFigure(
        original,
        provenance.reportId,
        'user',
        path.replace('partI', 'partII'),
        null,
      ),
    ).toMatchObject({ value: '0', lineSum: '0', totalLines: 0, lines: [], nextOffset: null });
    // A valid archived envelope can preserve an internally inconsistent historical result.
    payload.summary.form8949Totals.partI.gain = '400.00';
    function reseal() {
      const manifest = {
        format: provenance.format,
        inputs: provenance.inputs,
        outputHash: digest(payload),
      };
      return { ...payload, provenance: { ...manifest, reportId: digest(manifest) } };
    }
    let archived = reseal();
    expect(
      explainSavedFigure(archived, archived.provenance.reportId, 'user', path, null),
    ).toMatchObject({ value: '400.00', lineSum: '397.5', matchesRecordedLines: false });
    delete payload.summary.form8949;
    archived = reseal();
    expect(() =>
      explainSavedFigure(archived, archived.provenance.reportId, 'user', path, null),
    ).toThrow();
  });

  it('keeps the first archived import after a correction, retry and user purge', async () => {
    const owner = await newUser();
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id,memo',
      '2024-01-01T12:00:00Z,trade,USD,100,BTC,1,buy,purchase',
      '2025-02-05T10:00:00Z,trade,BTC,1,USD,310,sell,"desk A, original"',
    ].join('\n');
    const imported = ImportSchema.parse(await (await importCsv(owner, csv)).json());
    const path = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const current = async () =>
      verifyReport(await (await call('POST', path, { json: settings })).json()).provenance.reportId;
    const save = (id: string) => call('POST', path, { json: { ...settings, archiveReportId: id } });
    const first = await current();
    expect((await save(first)).status).toBe(200);
    const report = path + '/' + first;
    const eventId = 'canonical:coinbase:sell';
    const explanation = FigureExplanation.parse(
      await (await call('GET', report + '/explain?path=/disposals/0/proceeds')).json(),
    );
    const source = explanation.sourceTransactions.find((row) => row.eventId === eventId)!;
    const url = source.archivedSourceHref!;
    const before = await call('GET', url);
    expect(before.status).toBe(200);
    expect(before.headers.get('Cache-Control')).toBe('private, no-store');
    const bytes = await before.text();
    expect(JSON.parse(bytes)).toMatchObject({
      eventId,
      importId: imported.importId,
      sha256: imported.sha256,
      filename: 'history.csv',
      sourceRows: {
        header: csv.split('\n')[0]!.split(','),
        rows: [
          {
            line: 3,
            fields: [
              '2025-02-05T10:00:00Z',
              'trade',
              'BTC',
              '1',
              'USD',
              '310',
              'sell',
              'desk A, original',
            ],
          },
        ],
      },
    });
    // The memo is ignored by the importer. A retry can match the same calculation even though the raw bytes changed.
    const memo = csv.replace('desk A, original', 'desk B, updated');
    await importCsv(owner, memo);
    expect(await current()).toBe(first);
    expect((await save(first)).status).toBe(200);
    expect(await (await call('GET', url)).text()).toBe(bytes);
    expect(await (await call('GET', source.currentLedgerHref)).text()).toContain('desk B, updated');
    // A changed amount yields a new archive, whose reference resolves independently.
    await importCsv(owner, memo.replace('USD,310', 'USD,350'));
    const updated = await current();
    expect(updated).not.toBe(first);
    expect((await save(updated)).status).toBe(200);
    expect(await (await call('GET', url.replace(first, updated))).text()).toContain('"350"');
    expect(await (await call('GET', url)).text()).toBe(bytes);
    expect((await call('GET', url, { key: null })).status).toBe(401);
    expect((await call('GET', url, { key: keyB })).status).toBe(404);
    expect((await call('GET', url.replace(owner, await newUser()))).status).toBe(404);
    expect((await call('GET', report + '/sources?eventId=constructor')).status).toBe(404);
    await call('DELETE', '/v1/users/' + owner);
    expect((await call('GET', url)).status).toBe(404);
  });

  it('uses only taxable archived receipts, keeping their original indices across pages', () => {
    const payload = {
      reportingCurrency: 'JPY',
      summary: { model: 'jp_miscellaneous_income', incomeTotal: '13.00', expenses: '0' },
      income: Array.from({ length: 52 }, (_, index) => ({
        id: String(index),
        asset: 'BTC',
        value: '0.25',
        taxable: index !== 1,
      })),
      expenses: [],
    };
    const at = (offset: number) =>
      explainJapaneseTotal(payload, 'report', '/summary/incomeTotal', 'income', offset);
    expect(at(0)).toMatchObject({
      value: '13.00',
      lineSum: '12.75',
      matchesRecordedLines: false,
      totalLines: 51,
      nextOffset: 50,
    });
    expect(at(0)?.lines[1]?.path).toBe('/income/2/value');
    expect(at(50)).toMatchObject({
      nextOffset: null,
      lines: [{ recordId: '51', path: '/income/51/value' }],
    });
    expect(
      explainJapaneseTotal(payload, 'report', '/summary/expenses', 'expenses', 0),
    ).toMatchObject({ lines: [], matchesRecordedLines: true, value: '0' });
    expect(() =>
      explainJapaneseTotal(
        { ...payload, income: undefined },
        'report',
        '/summary/incomeTotal',
        'income',
        0,
      ),
    ).toThrow();
    expect(
      explainJapaneseTotal(
        { ...payload, summary: { model: 'us_capital_gains' } },
        'report',
        '/summary/expenses',
        'expenses',
        0,
      ),
    ).toBeNull();
  });

  it('traces each Japanese disposal subtotal across pages of saved rows, including a loss', async () => {
    const owner = await newUser();
    const sales = Array.from({ length: 51 }, (_, i) => {
      const second = String(i).padStart(2, '0');
      return (
        '2025-03-01T12:00:' +
        second +
        'Z,trade,BTC,1,JPY,' +
        (i === 50 ? '95.25,JPY,0.75' : '100.5,JPY,0.5') +
        ',s' +
        second
      );
    });
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
      '2025-01-01T00:00:00Z,trade,JPY,5100,BTC,51,,,buy',
      ...sales,
    ].join('\n');
    expect((await importCsv(owner, csv)).status).toBe(201);
    const base = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'jp', taxYear: 2025 };
    const result = await (await call('POST', base, { json: settings })).json();
    const { reportId } = verifyReport(result).provenance;
    expect(
      (await call('POST', base, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const url = base + '/' + reportId + '/explain?path=';
    for (const [field, value, lastValue] of [
      ['gain', '-5.5', '-5.5'],
      ['proceeds', '5120.25', '95.25'],
      ['sellingCosts', '25.75', '0.75'],
      ['costBasis', '5100', '100'],
    ]) {
      const path = '/summary/disposals/' + field;
      const read = async (offset: number) => {
        const response = await call('GET', url + path + '&offset=' + offset);
        expect(response.status).toBe(200);
        return JapaneseTotalExplanation.parse(await response.json());
      };
      const first = await read(0);
      expect(first).toMatchObject({
        kind: 'jp_record_total',
        collection: 'disposals',
        unit: 'JPY',
        value,
        lineSum: value,
        matchesRecordedLines: true,
        totalLines: 51,
        nextOffset: 50,
      });
      expect(first.lines).toHaveLength(50);
      const last = await read(50);
      expect(last).toMatchObject({
        lineSum: value,
        nextOffset: null,
        lines: [{ path: '/disposals/50/' + field, value: lastValue }],
      });
      expect(await (await call('GET', url + last.lines[0]!.path)).json()).toMatchObject({
        value: lastValue,
        unit: 'JPY',
      });
    }
    expect((await call('GET', url + '/summary/shortTerm/gain')).status).toBe(404);
    expect((await call('GET', url + '/summary/disposals/quantity')).status).toBe(400);
    expect((await call('GET', url + '/summary/disposals/gain', { key: keyB })).status).toBe(404);
  });

  it('traces unrounded US holding-period totals across original disposal indices', async () => {
    const owner = await newUser();
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id',
      '2023-01-01T00:00:00Z,trade,USD,1,ETH,1,,,lt-buy',
      '2025-01-01T00:00:00Z,trade,USD,51,BTC,51,,,st-buy',
      '2025-03-01T12:00:25.500Z,trade,ETH,1,USD,0.875,USD,0.005,lt-sale',
      ...Array.from({ length: 51 }, (_, index) => {
        const sec = String(index).padStart(2, '0');
        return '2025-03-01T12:00:' + sec + 'Z,trade,BTC,1,USD,1.005,USD,0.004,s' + sec;
      }),
    ].join('\n');
    expect((await importCsv(owner, csv)).status).toBe(201);
    const base = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const result = await (await call('POST', base, { json: settings })).json();
    const { reportId } = verifyReport(result).provenance;
    expect(
      (await call('POST', base, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const url = base + '/' + reportId + '/explain?path=';
    for (const [field, shortValue, longValue] of [
      ['proceeds', '51.255', '0.875'],
      ['sellingCosts', '0.204', '0.005'],
      ['costBasis', '51', '1'],
      ['gain', '0.051', '-0.13'],
    ]) {
      const longPath = '/summary/longTerm/' + field;
      const long = UsTermTotalExplanation.parse(await (await call('GET', url + longPath)).json());
      expect(long).toMatchObject({
        path: longPath,
        bucket: 'longTerm',
        value: longValue,
        lineSum: longValue,
        totalLines: 1,
        matchesRecordedLines: true,
        nextOffset: null,
      });
      const longRow = await (await call('GET', url + long.lines[0]!.path)).json();
      expect(longRow).toMatchObject({ value: longValue, disposal: { asset: 'ETH', term: 'long' } });
      const shortPath = '/summary/shortTerm/' + field;
      const first = UsTermTotalExplanation.parse(await (await call('GET', url + shortPath)).json());
      expect(first).toMatchObject({
        bucket: 'shortTerm',
        value: shortValue,
        lineSum: shortValue,
        totalLines: 51,
        nextOffset: 50,
      });
      expect(first.lines).toHaveLength(50);
      expect(first.lines.map((line) => line.path)).not.toContain(long.lines[0]!.path);
      const last = UsTermTotalExplanation.parse(
        await (await call('GET', url + shortPath + '&offset=50')).json(),
      );
      expect(last).toMatchObject({
        lineSum: shortValue,
        nextOffset: null,
        lines: [{ path: '/disposals/51/' + field }],
      });
    }
    const form = await (await call('GET', url + '/summary/form8949Totals/partI/gain')).json();
    expect(FormTotalExplanation.parse(form).value).toBe('0');
    expect((await call('GET', url + '/summary/shortTerm/quantity')).status).toBe(400);
    expect((await call('GET', url + '/summary/shortTerm/gain', { key: keyB })).status).toBe(404);
  });

  it('preserves recorded zero, missing subtotals and the stored non-long grouping', () => {
    const row = {
      id: 'missing-basis',
      asset: 'ETH',
      term: null,
      gain: '1',
      proceeds: '1',
      sellingCosts: '0',
      costBasis: '0',
    };
    const explain = (bucket: 'longTerm' | 'shortTerm', gain?: string) =>
      explainUsTermTotal(
        {
          reportingCurrency: 'USD',
          summary: { model: 'us_capital_gains', [bucket]: { gain } },
          disposals: [row],
        },
        'archive',
        '/summary/' + bucket + '/gain',
        bucket,
        'gain',
        0,
      );
    expect(explain('longTerm')).toBeNull();
    expect(explain('longTerm', '0')).toMatchObject({
      value: '0',
      lineSum: '0',
      totalLines: 0,
      matchesRecordedLines: true,
    });
    expect(explain('shortTerm', '2')).toMatchObject({
      value: '2',
      lineSum: '1',
      totalLines: 1,
      matchesRecordedLines: false,
    });
  });

  it('distinguishes an absent Japanese disposal total from stored zero and an inconsistent total', () => {
    const at = (disposals: Record<string, string> | undefined) =>
      explainJapaneseDisposalTotal(
        {
          reportingCurrency: 'JPY',
          summary: { model: 'jp_miscellaneous_income', disposals },
          disposals: [],
        },
        'report',
        '/summary/disposals/gain',
        'gain',
        0,
      );
    expect(at(undefined)).toBeNull();
    expect(at({ gain: '0' })).toMatchObject({
      value: '0',
      lineSum: '0',
      totalLines: 0,
      lines: [],
      matchesRecordedLines: true,
    });
    expect(at({ gain: '-0.01' })).toMatchObject({
      value: '-0.01',
      lineSum: '0',
      matchesRecordedLines: false,
    });
  });

  it('traces US ordinary income before rounding to taxable receipts from the archived ledger', async () => {
    const owner = await newUser();
    const header =
      'timestamp,type,received_asset,received_quantity,id,value,value_currency,income_type';
    await importCsv(
      owner,
      [
        header,
        '2025-02-01T12:00:00Z,income,ETH,1,reward,7.014,USD,staking',
        '2025-03-01T12:00:00Z,income,ETH,1,interest,2.014,USD,interest',
      ].join('\n'),
    );
    const base = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'us', taxYear: 2025 };
    const result = await (await call('POST', base, { json: settings })).json();
    const { reportId } = verifyReport(result).provenance;
    expect(
      (await call('POST', base, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const url = base + '/' + reportId + '/explain?path=';
    const response = await call('GET', url + '/summary/ordinaryIncome');
    expect(response.status).toBe(200);
    const total = UsOrdinaryIncomeExplanation.parse(await response.json());
    expect(total).toMatchObject({
      value: '9.028',
      lineSum: '9.028',
      matchesRecordedLines: true,
      reportedOrdinaryIncome: '9.03',
      totalLines: 2,
    });
    expect(await (await call('GET', url + total.lines[1]!.path)).json()).toMatchObject({
      value: '2.014',
    });
    expect((await call('GET', url + '/summary/ordinaryIncome', { key: keyB })).status).toBe(404);
    expect((await call('GET', url + '/summary/incomeTotal')).status).toBe(404);
    expect((await call('GET', url + '/summary/disposals/gain')).status).toBe(404);
  });

  it('dates receipts only from valid saved instants and zones without changing amounts', () => {
    const receipt = (timeZone: unknown, receivedAt: unknown = '2025-05-01T00:30:00Z') =>
      explainUsOrdinaryIncome(
        {
          reportingCurrency: 'USD',
          taxYear: 2025,
          timeZone,
          rulePack: { id: 'us' },
          summary: { model: 'us_capital_gains', ordinaryIncome: '12' },
          income: [{ id: '1', asset: 'ETH', value: '12', taxable: true, receivedAt }],
        },
        'id',
        '/summary/ordinaryIncome',
        0,
      );
    expect(receipt('America/New_York')?.lines[0]?.date).toBe('2025-04-30');
    expect(receipt('Asia/Tokyo', '2025-05-01T17:30:00+01:00')?.lines[0]?.date).toBe('2025-05-02');
    for (const result of [
      receipt(undefined),
      receipt('Unknown/Zone'),
      receipt('Asia/Tokyo', '2025-02-30T00:00:00Z'),
      receipt('UTC', '2025-03-01T00:00:00'),
      receipt('UTC', 42),
    ]) {
      expect(result?.lines).toEqual([
        { path: '/income/0/value', recordId: '1', description: 'ETH', value: '12' },
      ]);
      expect(result?.matchesRecordedLines).toBe(true);
    }
  });

  it('preserves original indices across non-taxable receipts and missing older rounding metadata', () => {
    const payload = {
      reportingCurrency: 'USD',
      summary: { model: 'us_capital_gains', ordinaryIncome: '101.000' },
      income: Array.from({ length: 52 }, (_, i) => ({
        id: String(i),
        asset: 'BTC',
        value: '2',
        taxable: i !== 1,
      })),
    };
    const at = (offset: number) =>
      explainUsOrdinaryIncome(payload, 'id', '/summary/ordinaryIncome', offset);
    expect(at(0)).toMatchObject({
      value: '101.000',
      lineSum: '102',
      totalLines: 51,
      matchesRecordedLines: false,
      reportedOrdinaryIncome: null,
      nextOffset: 50,
    });
    expect(at(50)?.lines).toMatchObject([{ path: '/income/51/value', recordId: '51' }]);
    expect(
      explainUsOrdinaryIncome(
        { ...payload, summary: { model: 'jp_miscellaneous_income' } },
        'id',
        '/summary/ordinaryIncome',
        0,
      ),
    ).toBeNull();
  });

  it('retains category subtotals and the record positions of their taxable contributors', () => {
    const income = [
      { id: 'other', asset: 'ETH', incomeType: 'mining', taxable: true, value: '8' },
      { id: 'untaxed', asset: 'ETH', incomeType: 'staking', taxable: false, value: '3' },
      { id: 'reward', asset: 'ETH', incomeType: 'staking', taxable: true, value: '2.25' },
    ];
    const payload = {
      reportingCurrency: 'JPY',
      summary: {
        model: 'jp_miscellaneous_income',
        income: { staking: '2.250', mining: '8', other: '0' },
      },
      income,
    };
    const at = (category: string) =>
      explainJapaneseTotal(payload, 'report', '/summary/income/' + category, 'income', 0);
    expect(at('staking')).toMatchObject({
      value: '2.250',
      lineSum: '2.25',
      matchesRecordedLines: true,
      totalLines: 1,
      lines: [{ recordId: 'reward', path: '/income/2/value' }],
    });
    expect(at('airdrop')).toBeNull();
    expect(at('other')).toMatchObject({ value: '0', totalLines: 0 });
    payload.summary.income.staking = '2.35';
    expect(at('staking')).toMatchObject({
      value: '2.35',
      lineSum: '2.25',
      matchesRecordedLines: false,
    });
  });

  it('explains Japanese average basis, taxable income, and deductible expense rows', async () => {
    const user = await newUser();
    const imported = await importCsv(
      user,
      [
        'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,fee_asset,fee_quantity,id,value,value_currency,income_type',
        '2025-01-01T12:00:00Z,trade,JPY,1000,BTC,1,,,buy,,,',
        '2025-02-01T12:00:00Z,trade,BTC,0.5,JPY,800,,,sale,,,',
        '2025-03-01T12:00:00Z,income,,,ETH,0.1,,,reward,250,JPY,staking',
        '2025-04-01T12:00:00Z,fee,,,,,JPY,10,charge,,,',
      ].join('\n'),
    );
    expect(imported.status).toBe(201);
    const base = '/v1/users/' + user + '/calculations';
    const settings = { jurisdiction: 'jp', taxYear: 2025, methods: { default: 'MOVING_AVERAGE' } };
    const report = await (await call('POST', base, { json: settings })).json();
    const { reportId } = verifyReport(report).provenance;
    expect(
      (await call('POST', base, { json: { ...settings, archiveReportId: reportId } })).status,
    ).toBe(200);
    const explain = async (path: string) => {
      const result = await call(
        'GET',
        base + '/' + reportId + '/explain?' + new URLSearchParams({ path }),
      );
      expect(result.status).toBe(200);
      return FigureExplanation.parse(await result.json());
    };
    for (const [field, row, amount] of [
      ['incomeTotal', '/income/0/value', '250'],
      ['income/staking', '/income/0/value', '250'],
      ['expenses', '/expenses/0/value', '10'],
    ]) {
      const url = base + '/' + reportId + '/explain?path=/summary/' + field;
      const response = await call('GET', url);
      expect(response.status).toBe(200);
      const total = JapaneseTotalExplanation.parse(await response.json());
      expect(total).toMatchObject({
        value: amount,
        unit: 'JPY',
        lineSum: amount,
        matchesRecordedLines: true,
        jurisdiction: 'jp',
        taxYear: 2025,
        timeZone: 'Asia/Tokyo',
        lines: [
          { path: row, value: amount, date: field === 'expenses' ? '2025-04-01' : '2025-03-01' },
        ],
      });
      expect(await explain(total.lines[0]!.path)).toMatchObject({ value: amount });
      expect((await call('GET', url, { key: keyB })).status).toBe(404);
    }
    expect(await explain('/disposals/0/costBasis')).toMatchObject({
      value: '500',
      unit: 'JPY',
      row: { averageBasis: { method: 'MOVING_AVERAGE', poolQuantity: '1', poolCost: '1000' } },
      lotHistory: { status: 'not_applicable', lots: [] },
    });
    expect(await explain('/income/0/value')).toMatchObject({
      value: '250',
      unit: 'JPY',
      row: { incomeType: 'staking' },
      timeZone: 'Asia/Tokyo',
      taxYear: 2025,
      valuationInputs: [
        { field: 'value', amount: '250', source: { kind: 'event_value', asset: 'ETH' } },
      ],
      sourceTransactions: [{ eventId: 'canonical:coinbase:reward' }],
    });
    expect(await explain('/expenses/0/value')).toMatchObject({
      value: '10',
      unit: 'JPY',
      valuationInputs: [
        { field: 'value', amount: '10', source: { kind: 'report_currency', asset: 'fiat:JPY' } },
      ],
      sourceTransactions: [{ eventId: 'canonical:coinbase:charge' }],
    });
  });

  it('requires authentication, isolates both tenants and users, and purges saved reports', async () => {
    const owner = await newUser();
    const other = await newUser();
    const path = '/v1/users/' + owner + '/calculations';
    const settings = { jurisdiction: 'jp', taxYear: 2025 };
    const response = await call('POST', path, { json: settings });
    const id = verifyReport(await response.json()).provenance.reportId;
    expect((await call('POST', path, { json: { ...settings, archiveReportId: id } })).status).toBe(
      200,
    );
    expect((await call('GET', path + '/' + id, { key: null })).status).toBe(401);
    expect((await call('GET', path + '/' + id, { key: keyB })).status).toBe(404);
    expect((await call('GET', path, { key: keyB })).status).toBe(404);
    expect((await call('GET', '/v1/users/' + other + '/calculations/' + id)).status).toBe(404);
    expect((await call('GET', path + '/invalid')).status).toBe(400);
    expect((await call('GET', path + '?cursor=invalid')).status).toBe(400);
    await call('DELETE', '/v1/users/' + owner);
    expect((await call('GET', path + '/' + id)).status).toBe(404);
  });
});

describe('correction amounts across reporting currencies', () => {
  it('preserves a quoted currency in ledger history and excludes it from other reports', async () => {
    const user = await newUser();
    await importCsv(user);
    const root = '/v1/users/' + user;
    const eventId = 'canonical:coinbase:t3';
    const action = { type: 'classify_withdrawal', as: 'spent', proceeds: '1000', currency: 'JPY' };
    const send = (currency: unknown) =>
      call('POST', root + '/overrides', { json: { eventId, action: { ...action, currency } } });
    for (const currency of ['eur', 'EUR', '', null])
      expect((await send(currency)).status).toBe(400);
    const saved = await send('JPY');
    expect(saved.status).toBe(201);
    expect(await saved.json()).toMatchObject({ action });
    const us = await calculate(user);
    expect(us.overrides).toMatchObject([{ status: 'not_applicable', reason: 'currency_mismatch' }]);
    expect(us.issues.map((i) => i.kind)).toContain('unmatched_withdrawal');
    const jp = await call('POST', root + '/calculations', {
      json: { jurisdiction: 'jp', taxYear: 2025 },
    });
    expect(await jp.json()).toMatchObject({ overrides: [{ status: 'applied' }] });
    const ledger = await call('GET', root + '/ledger-export?format=json');
    expect(await ledger.json()).toMatchObject({ overrides: [{ action }] });
  });
});

describe('matched transfer corrections', () => {
  async function fixture() {
    const user = await newUser();
    const root = '/v1/users/' + user;
    const deposit = 'canonical:vault:receive',
      send = 'canonical:coinbase:send';
    const receive = (amount: string) =>
      importCsv(
        user,
        'timestamp,type,received_asset,received_quantity,id\n2025-01-01T05:05:00Z,deposit,BTC,' +
          amount +
          ',receive',
        'vault',
      );
    await receive('0.99');
    await importCsv(
      user,
      'timestamp,type,sent_asset,sent_quantity,id\n2025-01-01T04:55:00Z,withdrawal,BTC,1,send',
    );
    const report = async (jurisdiction = 'us') =>
      CalculationSchema.parse(
        await (
          await call('POST', root + '/calculations', { json: { jurisdiction, taxYear: 2025 } })
        ).json(),
      );
    const draft = async (jurisdiction = 'us') => {
      const r = await report(jurisdiction);
      const { ledger, overrides } = r.provenance!.inputs;
      const currency = r.reportingCurrency;
      const transferId = r.transferMatches[0]!.transferId;
      return {
        eventId: deposit,
        action: { type: 'set_cost_basis', costBasis: '0', currency },
        match: { transferId, currency, ledger, overrides },
      };
    };
    const post = (json: unknown, key = keyA) =>
      call('POST', root + '/overrides/matched-transfer', { json, key });
    const history = async () =>
      OverrideListSchema.parse(await (await call('GET', root + '/overrides')).json()).data;
    return { root, send, deposit, receive, report, draft, post, history };
  }

  it('rejects a stale import even when both IDs still match, then applies the latest basis once', async () => {
    const { draft, post, receive, history, report } = await fixture();
    const old = await draft();
    await receive('0.985');
    const current = await draft();
    expect(current.match.transferId).toBe(old.match.transferId);
    expect(current.match.ledger).not.toBe(old.match.ledger);
    const stale = await post(old);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { code: 'match_changed' } });
    expect(await history()).toEqual([]);
    const saved = await post({ ...current, note: 'confirmed' });
    expect(saved.status).toBe(201);
    const row = await saved.json();
    expect(row).toMatchObject({
      eventId: current.eventId,
      action: current.action,
      note: 'confirmed',
    });
    expect(row).not.toHaveProperty('match');
    expect((await post(current)).status).toBe(409);
    expect(await history()).toEqual([row]);
    expect((await report()).transferMatches).toHaveLength(0);
    expect((await report('jp')).transferMatches).toHaveLength(1);
  });

  it('checks history even when the other currency changed and honors an explicit zero spend', async () => {
    const { draft, post, history, send, report } = await fixture();
    const before = await draft('jp');
    expect((await post(await draft())).status).toBe(201);
    expect((await post(before)).status).toBe(409);
    const fresh = await draft('jp');
    expect(fresh.match.ledger).toEqual(before.match.ledger);
    expect(fresh.match.overrides).not.toEqual(before.match.overrides);
    expect(
      (
        await post({
          ...fresh,
          eventId: send,
          action: { type: 'classify_withdrawal', as: 'spent', proceeds: '0', currency: 'JPY' },
        })
      ).status,
    ).toBe(201);
    expect(await history()).toHaveLength(2);
    expect((await report('jp')).transferMatches).toHaveLength(0);
  });

  it('rejects forged targets, incompatible choices, missing evidence and cross-tenant requests', async () => {
    const { draft, send, post, history, report } = await fixture();
    const input = await draft();
    expect((await post(input, keyB)).status).toBe(404);
    expect((await post({ ...input, match: undefined })).status).toBe(400);
    expect((await post({ ...input, match: { ...input.match, ledger: 'bad' } })).status).toBe(400);
    for (const change of [
      { eventId: send },
      { match: { ...input.match, transferId: 'other' } },
      { action: { ...input.action, currency: 'JPY' } },
      { action: { ...input.action, currency: undefined } },
      { action: { type: 'classify_withdrawal', as: 'spent' } },
      { eventId: send, action: { type: 'classify_withdrawal', as: 'own_wallet' } },
      { eventId: send, action: { type: 'classify_withdrawal', as: 'spent', proceeds: '1' } },
      { action: { type: 'set_unit_price', asset: 'BTC', currency: 'USD', unitPrice: '1' } },
    ])
      expect((await post({ ...input, ...change })).status).toBe(409);
    expect(await history()).toEqual([]);
    expect(
      (
        await post({
          ...input,
          eventId: send,
          action: { type: 'classify_withdrawal', as: 'spent' },
        })
      ).status,
    ).toBe(201);
    expect((await report('jp')).transferMatches).toHaveLength(0);
  });

  it('accepts at most one of two simultaneous choices from the same report', async () => {
    const { draft, send, post, history } = await fixture();
    const input = await draft();
    const results = await Promise.all([
      post(input),
      post({
        ...input,
        eventId: send,
        action: { type: 'classify_withdrawal', as: 'spent', proceeds: '10', currency: 'USD' },
      }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await history()).toHaveLength(1);
  });
});

describe('confirmed spam deposits', () => {
  async function setupSpam() {
    const user = await newUser(),
      root = '/v1/users/' + user,
      eventId = 'canonical:vault:receive';
    await importCsv(
      user,
      'timestamp,type,received_asset,received_quantity,id\n2025-01-01T05:05:00Z,deposit,BTC,0.99,receive',
      'vault',
    );
    const report = async (jurisdiction = 'us') =>
      CalculationSchema.parse(
        await (
          await call('POST', root + '/calculations', { json: { jurisdiction, taxYear: 2025 } })
        ).json(),
      );
    const original = await report();
    const { spamAccount, receivedAt, asset, quantity } = original.issues.find(
      (i) => i.kind === 'missing_basis',
    )!.params;
    expect(spamAccount).toBe('vault');
    const action = { type: 'mark_spam', accountId: spamAccount, asset, quantity, receivedAt };
    const post = (value: unknown, key = keyA) =>
      call('POST', root + '/overrides', { key, json: { eventId, action: value } });
    return { user, eventId, root, report, original, action, post };
  }
  it('retains source evidence and reversible history across both reports', async () => {
    const { root, report, original, action, post } = await setupSpam();
    expect((await post(action, keyB)).status).toBe(404);
    expect((await post({ ...action, currency: 'USD' })).status).toBe(400);
    expect((await post({ ...action, quantity: '2' })).status).toBe(422);
    const r = await post(action);
    expect(r.status).toBe(201);
    const saved = (await r.json()) as { id: string };
    expect((await post(action)).status).toBe(422);
    for (const country of ['us', 'jp']) {
      const current = await report(country);
      expect(current.issues).toEqual([]);
      expect(current.overrides).toMatchObject([{ overrideId: saved.id, status: 'applied' }]);
      expect(current.provenance?.inputs.ledger).toEqual(original.provenance?.inputs.ledger);
      expect(current.provenance?.inputs.overrides).not.toEqual(
        original.provenance?.inputs.overrides,
      );
    }
    const ledger = await (await call('GET', root + '/ledger-export?format=json')).json();
    expect(ledger).toMatchObject({ overrides: [{ action }] });
    expect((await post({ type: 'revoke', overrideId: saved.id })).status).toBe(201);
    const restored = await report();
    expect(restored.issues).toEqual(original.issues);
    expect(restored.overrides[0]?.status).toBe('revoked');
  });
  it('preserves the matched transfer when the other leg arrives later', async () => {
    const { user, report, action, post } = await setupSpam();
    expect((await post(action)).status).toBe(201);
    await importCsv(
      user,
      'timestamp,type,sent_asset,sent_quantity,id\n2025-01-01T04:55:00Z,withdrawal,BTC,1,send',
    );
    const current = await report();
    expect(current.transferMatches).toHaveLength(1);
    expect(current.overrides[0]).toMatchObject({
      status: 'not_applicable',
      reason: 'spam_transfer',
    });
    expect((await post(action)).status).toBe(422);
  });
  it('refuses partial returns even without a direct transfer match', async () => {
    const { user, action, post, report } = await setupSpam();
    await importCsv(
      user,
      'timestamp,type,sent_asset,sent_quantity,id\n2024-12-20T04:55:00Z,withdrawal,BTC,0.5,send',
    );
    const current = await report();
    expect(current.transferMatches).toHaveLength(0);
    const issue = current.issues.find((i) => i.kind === 'missing_basis');
    expect(issue?.params).toMatchObject({ returned: '0.5', quantity: '0.49' });
    expect(issue?.params).not.toHaveProperty('spamAccount');
    expect((await post(action)).status).toBe(422);
  });
  it('rejects a current transfer and a basis entered only in yen', async () => {
    const { user, action, post } = await setupSpam();
    await importCsv(
      user,
      'timestamp,type,sent_asset,sent_quantity,id\n2025-01-01T04:55:00Z,withdrawal,BTC,1,send',
    );
    expect((await post(action)).status).toBe(422);
    const other = await setupSpam();
    expect(
      (await other.post({ type: 'set_cost_basis', costBasis: '0', currency: 'JPY' })).status,
    ).toBe(201);
    expect((await other.post(other.action)).status).toBe(422);
  });
});
