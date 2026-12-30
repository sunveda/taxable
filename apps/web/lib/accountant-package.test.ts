import { readFileSync } from 'node:fs';
import { parseCsvRecords } from '@svdt/importers';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { sampleStatementId, type Statement } from './broker-statements';
import { demoBackend } from './demo-backend';
import { describeValuation } from './describe-valuation';
import { accountantPackage } from './accountant-package';
import type { Calculation } from './api-types';

const fixture = readFileSync(
  new URL('../../api/test/fixtures/us-2025-calculation.json', import.meta.url),
  'utf8',
);
const unpack = async (json: string, demo = false, statement?: Statement) =>
  Object.fromEntries(
    Object.entries(unzipSync(await accountantPackage(json, demo, statement))).map(
      ([name, data]) => [name, strFromU8(data)],
    ),
  );
function rows(csv: string) {
  const [header, ...records] = parseCsvRecords(csv, { strictQuotes: true });
  return records.map(({ fields }) =>
    Object.fromEntries(header!.fields.map((key, i) => [key, fields[i]])),
  );
}
describe('accountant package', () => {
  it('repeats the same ZIP bytes across download times and out-of-order original checks', async () => {
    const a = ['11111111-1111-4111-8111-111111111111', new Uint8Array([1, 2, 3])] as const;
    const b = ['22222222-2222-4222-8222-222222222222', new Uint8Array([6, 5, 4])] as const;
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 0, 1));
      const plain = await accountantPackage(fixture, false);
      const first = await accountantPackage(fixture, false, undefined, undefined, new Map([a, b]));
      vi.setSystemTime(new Date(2027, 5, 10));
      const second = await accountantPackage(fixture, false, undefined, undefined, new Map([b, a]));
      expect(Buffer.from(first).equals(second)).toBe(true);
      expect(Buffer.from(plain).equals(await accountantPackage(fixture, false))).toBe(true);
      expect(Buffer.from(plain).equals(second)).toBe(false);
      expect(strFromU8(unzipSync(second)['calculation.json']!)).toBe(fixture);
    } finally {
      vi.useRealTimers();
    }
  });
  it('includes identified lots and spreadsheet-safe record references only for reports that contain them', async () => {
    const calc: Calculation = JSON.parse(fixture);
    expect((await unpack(fixture))['lot-identifications.csv']).toBeUndefined();
    const trade = calc.disposals[0]!;
    calc.specificIdentifications = [
      {
        accountId: trade.accountId,
        asset: trade.asset,
        eventId: trade.eventId,
        reference: '=order,7',
        lots: [{ lotId: trade.lotId!, quantity: trade.quantity }],
      },
    ];
    const files = await unpack(JSON.stringify(calc));
    expect(rows(files['lot-identifications.csv']!)).toEqual([
      {
        accountId: 'coinbase',
        asset: 'BTC',
        eventId: trade.eventId,
        lotId: trade.lotId,
        quantity: '0.01',
        reference: "'=order,7",
      },
    ]);
    expect(files['README.txt']).toContain('lot-identifications.csv');
  });
  it('exports the recorded matched transfer ID and leaves historical orphan issues unlinked', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const transferId = 'transfer:withdrawal>deposit,1';
    const base = { ...calc.issues[0]!, kind: 'orphaned_override', eventIds: ['withdrawal'] };
    calc.transferMatches = [{ transferId, withdrawalId: 'withdrawal', depositId: 'deposit,1' }];
    calc.issues = [
      {
        ...base,
        id: 'current',
        params: { eventId: 'withdrawal', reason: 'matched_transfer_source', transferId },
      },
      { ...base, id: 'historical', params: { eventId: 'withdrawal' } },
    ];
    const files = await unpack(JSON.stringify(calc));
    const [match] = rows(files['transfer-matches.csv']!);
    expect(match?.transferId).toBe(transferId);
    expect(rows(files['issues.csv']!).map((issue) => issue.matchedTransferId)).toEqual([
      transferId,
      '',
    ]);
  });

  it('exports only recorded balance warning details and preserves shortfall precision', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const base = calc.issues[0]!;
    const wallet = 'broker, 東京';
    const quantity = '0.100000000000000001';
    const params = { reason: 'disposal_source_balance', accountId: wallet, shortfall: quantity };
    calc.issues = [
      { ...base, id: 'wallet', kind: 'negative_balance', params },
      { ...base, id: 'pool', kind: 'negative_balance', params: { shortfall: '0.02' } },
      { ...base, id: 'other', kind: 'missing_price', params },
    ];
    const json = JSON.stringify(calc);
    const files = await unpack(json);
    expect(files['calculation.json']).toBe(json);
    expect(rows(files['issues.csv']!)).toMatchObject([
      {
        id: 'wallet',
        balanceReason: params.reason,
        accountId: wallet,
        shortfallQuantity: quantity,
      },
      { id: 'pool', balanceReason: '', accountId: '', shortfallQuantity: '0.02' },
      { id: 'other', balanceReason: '', accountId: '', shortfallQuantity: '' },
    ]);
  });

  it('exports the price proposed for each issue and the original direct or FX quote', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const base = calc.issues[0]!;
    const quotedAt = '2025-01-01T00:00:00.123+09:00';
    const reference = {
      asset: 'fiat:EUR',
      currency: 'USD',
      timestamp: quotedAt,
      unitPrice: '1.2500',
      source: 'FX, desk',
    };
    const issue = {
      ...base,
      id: 'fx-issue',
      kind: 'missing_price',
      suggestedResolution: {
        override: {
          eventId: 'income',
          action: { type: 'set_unit_price' as const, asset: 'XYZ', unitPrice: '25' },
        },
        message: 'Price proposal',
        confidence: 0.4,
        params: { quotedAt },
        referenceQuote: reference,
      },
    };
    calc.issues = [
      base,
      issue,
      {
        ...issue,
        id: 'direct-issue',
        suggestedResolution: {
          ...issue.suggestedResolution,
          referenceQuote: { ...reference, asset: 'XYZ', unitPrice: '25.0000', source: '=sample' },
        },
      },
    ];
    const files = await unpack(JSON.stringify(calc));
    const prices = rows(files['price-suggestions.csv']!);
    expect(prices).toHaveLength(2);
    expect(prices[0]).toEqual({
      issueId: 'fx-issue',
      eventId: 'income',
      asset: 'XYZ',
      suggestedUnitPrice: '25',
      currency: 'USD',
      confidence: '0.4',
      quoteEvidence: 'exchange_rate',
      quoteAsset: 'fiat:EUR',
      quoteUnitPrice: '1.2500',
      quoteCurrency: 'USD',
      provider: 'FX, desk',
      quotedAt,
    });
    expect(prices[1]).toMatchObject({
      issueId: 'direct-issue',
      quoteEvidence: 'direct_quote',
      quoteUnitPrice: '25.0000',
      provider: "'=sample",
    });
    const { referenceQuote: _referenceQuote, ...legacySuggestion } = issue.suggestedResolution;
    const legacyFiles = await unpack(
      JSON.stringify({ ...calc, issues: [{ ...issue, suggestedResolution: legacySuggestion }] }),
    );
    expect(rows(legacyFiles['price-suggestions.csv']!)[0]).toMatchObject({
      quoteEvidence: 'unrecorded',
      suggestedUnitPrice: '25',
      provider: '',
      quoteAsset: '',
      quoteCurrency: '',
      quoteUnitPrice: '',
      quotedAt,
    });
  });

  it('keeps transfer evidence at source precision and distinguishes an old match from a zero fee', async () => {
    const user = 'accountant-transfer-match';
    for (const [account, line] of [
      ['cold', '2025-05-01T10:00:00Z,withdrawal,BTC,0.123456789012345678,,,w'],
      ['=wallet', '2025-05-01T09:50:00Z,deposit,,,BTC,0.123456789012345678,d'],
    ] as const) {
      await demoBackend.importCsv(user, {
        account,
        filename: 'transfer.csv',
        importerId: 'svdt.canonical.v1',
        content: new TextEncoder().encode(
          'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id\n' + line,
        ),
      });
    }
    const calc = await demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2025 });
    const match = calc.transferMatches.find((m) => m.withdrawalId === 'canonical:cold:w')!;
    expect(match.evidence?.feeQuantity).toBe('0');
    const json = JSON.stringify(calc);
    const files = await unpack(json, true);
    expect(files['calculation.json']).toBe(json);
    const transfer = rows(files['transfer-matches.csv']!).find(
      (row) => row.transferId === match.transferId,
    );
    expect(transfer).toMatchObject({
      asset: 'BTC',
      evidenceStatus: 'recorded',
      fromAccountId: 'cold',
      toAccountId: "'=wallet",
      withdrawnAt: '2025-05-01T10:00:00Z',
      depositedAt: '2025-05-01T09:50:00Z',
      sentQuantity: '0.123456789012345678',
      receivedQuantity: '0.123456789012345678',
      feeQuantity: '0',
    });
    const nextYear = await demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2026 });
    const outside = nextYear.transferMatches.find((m) => m.transferId === match.transferId);
    expect(outside?.evidence).toBeNull();
    const later = await unpack(JSON.stringify(nextYear), true);
    expect(
      rows(later['transfer-matches.csv']!).find((r) => r.transferId === match.transferId),
    ).toMatchObject({
      evidenceStatus: 'outside_report_year',
      sentQuantity: '',
      feeQuantity: '',
    });
    const { withdrawalId, depositId, transferId } = match;
    const oldJson = JSON.stringify({
      ...JSON.parse(fixture),
      transferMatches: [{ withdrawalId, depositId, transferId }],
    });
    const legacy = await unpack(oldJson);
    expect(legacy['calculation.json']).toBe(oldJson);
    expect(rows(legacy['transfer-matches.csv']!)).toEqual([
      {
        withdrawalId,
        depositId,
        transferId,
        asset: '',
        evidenceStatus: 'unrecorded',
        fromAccountId: '',
        toAccountId: '',
        withdrawnAt: '',
        depositedAt: '',
        sentQuantity: '',
        receivedQuantity: '',
        feeQuantity: '',
      },
    ]);
  });
  it('exports the action, evidence and outcome for each correction and undo', async () => {
    const user = 'accountant-correction-history';
    await demoBackend.importCsv(user, {
      account: 'wallet',
      filename: 'history.csv',
      content: new TextEncoder().encode(
        'timestamp,type,received_asset,received_quantity,id\n2025-01-02T10:00:00Z,deposit,BTC,1,received',
      ),
      importerId: 'svdt.canonical.v1',
    });
    const eventId = 'canonical:wallet:received';
    const action = { type: 'set_cost_basis', costBasis: '1.230000000000000001' } as const;
    const note = '=税込,"証拠"\nsecond line';
    const edit = await demoBackend.addOverride(user, { eventId, action, note });
    const undo = await demoBackend.addOverride(user, {
      eventId,
      action: { type: 'revoke', overrideId: edit.id },
    });
    const calc = await demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2025 });
    const json = JSON.stringify(calc);
    const files = await unpack(json, true);
    expect(files['calculation.json']).toBe(json);
    expect(files['README.txt']).toContain('check currency in actionDetails');
    expect(files['README.txt']).toContain('元の取引記録と金額を照合');
    const evidence = rows(files['overrides.csv']!);
    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toMatchObject({
      overrideId: edit.id,
      status: 'revoked',
      evidenceStatus: 'recorded',
      actionType: action.type,
      createdAt: edit.createdAt,
      author: edit.author,
      note: "'" + note,
      revokesOverrideId: '',
    });
    expect(JSON.parse(evidence[0]!.actionDetails!)).toEqual(action);
    expect(evidence[1]).toMatchObject({
      overrideId: undo.id,
      status: 'applied',
      evidenceStatus: 'recorded',
      note: '',
      actionType: 'revoke',
      revokesOverrideId: edit.id,
    });
    const otherYear = await demoBackend.calculate(user, { jurisdiction: 'us', taxYear: 2026 });
    expect(otherYear.correctionHistory).toEqual([]);
    expect(JSON.stringify(otherYear)).not.toContain('税込');
    const otherFiles = await unpack(JSON.stringify(otherYear));
    expect(rows(otherFiles['overrides.csv']!)[0]).toMatchObject({
      evidenceStatus: 'outside_report_scope',
      note: '',
      author: '',
    });
    delete calc.correctionHistory;
    const legacy = await unpack(JSON.stringify(calc));
    expect(rows(legacy['overrides.csv']!)[0]).toMatchObject({
      overrideId: edit.id,
      status: 'revoked',
      evidenceStatus: 'unrecorded',
      actionType: '',
      author: '',
      note: '',
    });
  });

  it('joins corrections to available archived transfer legs in the ZIP', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const deposit = 'in,"東京"',
      withdrawal = '=sender',
      pair = 'transfer';
    const targets = [deposit, pair, 'missing'];
    calc.transferMatches = [{ transferId: pair, withdrawalId: withdrawal, depositId: deposit }];
    calc.correctionSourceEventIds = [deposit, withdrawal];
    calc.correctionHistory = targets.map((eventId, i) => ({
      id: 'fix-' + i,
      eventId,
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '1' },
      createdAt: '2025-01-02T10:00:00Z',
      author: 'owner',
    }));
    calc.overrides = calc.correctionHistory.map(({ id, eventId }) => ({
      overrideId: id,
      eventId,
      status: 'applied',
    }));
    calc.overrides.push({ overrideId: 'other-year', eventId: deposit, status: 'applied' });
    const files = await unpack(JSON.stringify(calc));
    expect(rows(files['correction-sources.csv']!)).toEqual([
      { overrideId: 'fix-0', eventId: deposit, sourceEventId: deposit, sourceRole: 'direct' },
      { overrideId: 'fix-1', eventId: pair, sourceEventId: deposit, sourceRole: 'deposit' },
      {
        overrideId: 'fix-1',
        eventId: pair,
        sourceEventId: "'" + withdrawal,
        sourceRole: 'withdrawal',
      },
    ]);
    expect(files['README.txt']).toContain(
      'report check-report-corrections "$package_dir" "$expected_report_id"',
    );
    calc.correctionSourceEventIds = [withdrawal];
    const partial = await unpack(JSON.stringify(calc));
    expect(rows(partial['correction-sources.csv']!)).toEqual([
      rows(files['correction-sources.csv']!)[2],
    ]);
    delete calc.correctionSourceEventIds;
    const old = await unpack(JSON.stringify(calc));
    expect(old['correction-sources.csv']).toBeUndefined();
    expect(old['README.txt']).not.toContain('correction-sources.csv');
  });

  it('preserves historical engine bytes and the archived disposal amounts', async () => {
    const json = readFileSync(
      new URL('../../api/test/fixtures/us-2025-calculation-v0.4.0.json', import.meta.url),
      'utf8',
    );
    const files = await unpack(json);
    expect(files['calculation.json']).toBe(json);
    expect(files['README.txt']).toContain('Engine: 0.4.0');
    expect(rows(files['form-8949-ledger-lines.csv']!)[0]).toMatchObject({
      disposalId: 'canonical:coinbase:t2#0.0',
      costBasis: '502.5',
      gain: '397.5',
    });
  });

  it('preserves the exact US report, rounded totals, source links, and unknown issue impacts', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const files = await unpack(fixture);
    expect(files['calculation.json']).toBe(fixture);
    expect(files['README.txt']).toContain(calc.provenance!.reportId);
    expect(files['README.txt']).toContain(
      'pnpm --filter @svdt/api --silent report verify "$package_dir/calculation.json" "$expected_report_id"',
    );
    const sale = calc.disposals[0]!;
    expect(rows(files['disposals.csv']!)[0]).toMatchObject({
      id: sale.id,
      eventId: sale.eventId,
      lotId: sale.lotId,
      proceeds: sale.proceeds,
      sellingCosts: sale.sellingCosts,
      gain: sale.gain,
    });
    expect(rows(files['summary.csv']!)).toContainEqual({
      field: 'form8949Totals.partI.gain',
      amount: '397.5',
    });
    expect(rows(files['issues.csv']!)[0]).toMatchObject({
      impactKnown: 'false',
      impactMin: '',
      impactMax: '',
    });
    expect(files['income.csv']).toContain('receivedAt');
    expect(rows(files['income.csv']!)).toEqual([]);
    if (calc.summary.model !== 'us_capital_gains') throw new Error('Wrong fixture');
    expect(rows(files['form-8949-ledger-lines.csv']!)).toEqual(calc.summary.form8949);
    expect(rows(files['price-suggestions.csv']!)).toEqual([]);
    expect(rows(files['lots.csv']!)).toMatchObject([
      { quantity: '0.02', costBasis: '1005', yearEndQuantity: '', yearEndCostBasis: '' },
      {
        quantity: '0.01',
        costBasis: '502.5',
        yearEndQuantity: '0.01',
        yearEndCostBasis: '502.5',
        parentLotId: calc.lots[0]!.id,
      },
    ]);
    expect(files['README.txt']).toContain('yearEndQuantity');
    expect(files['README.txt']).not.toContain('report check-report-worksheets');
    expect(Object.keys(files)).toHaveLength(14);
  });
  it('exports partial uses in order across years with exact remaining amounts', async () => {
    const user = 'partial-use-demo';
    await demoBackend.importCsv(user, {
      account: 'local',
      filename: 'partial.csv',
      importerId: 'svdt.canonical.v1',
      content: new TextEncoder().encode(
        [
          'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id',
          '2024-01-05T12:00:00Z,trade,USD,10.01,TRACE,4,start',
          '2024-02-05T12:00:00Z,trade,TRACE,1,USD,20,first',
          '2025-04-05T12:00:00Z,trade,TRACE,0.25,USD,11,second',
          '2026-06-05T12:00:00Z,trade,TRACE,1,USD,10,later',
        ].join('\n'),
      ),
    });
    const calc = await demoBackend.calculate(user, {
      jurisdiction: 'us',
      taxYear: 2025,
      methods: { default: 'FIFO' },
    });
    const files = await unpack(JSON.stringify(calc));
    const lotId = calc.lots.find((lot) => lot.asset === 'TRACE')!.id;
    const uses = rows(files['lot-reductions.csv']!);
    expect(uses).toHaveLength(
      calc.lots.reduce((n, lot) => n + (lot.yearEnd?.reductions?.length ?? 0), 0),
    );
    expect(uses.filter((use) => use.asset === 'TRACE')).toMatchObject([
      {
        lotId,
        kind: 'sale',
        eventId: 'canonical:local:first',
        quantity: '1',
        costBasis: '2.5025',
        remainingQuantity: '3',
        remainingCostBasis: '7.5075',
      },
      {
        lotId,
        kind: 'sale',
        eventId: 'canonical:local:second',
        quantity: '0.25',
        costBasis: '0.625625',
        remainingQuantity: '2.75',
        remainingCostBasis: '6.881875',
      },
    ]);
    expect(files['README.txt']).toContain('lot-reductions.csv');
    expect(files['README.txt']).toContain(
      'report check-report-lots "$package_dir" "$expected_report_id"',
    );
    expect(calc.disposals.filter((d) => d.asset === 'TRACE')).toHaveLength(1);
  });

  it('keeps both rounded lot allocations for one sale and their distinct disposal references', async () => {
    const user = 'rounded-ledger-lines-user';
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id',
      '2024-01-05T12:00:00Z,trade,USD,12.3456,TRACE,1,old-buy',
      '2026-01-07T12:00:00Z,trade,USD,20.5678,TRACE,1,new-buy',
      '2026-06-05T12:00:00Z,trade,TRACE,2,USD,31.115,sale%#&/選',
    ].join('\n');
    await demoBackend.importCsv(user, {
      account: 'test-broker',
      filename: 'lots.csv',
      content: new TextEncoder().encode(csv),
      importerId: 'svdt.canonical.v1',
    });
    const calc = await demoBackend.calculate(user, {
      jurisdiction: 'us',
      taxYear: 2026,
      methods: { default: 'FIFO' },
    });
    const files = await unpack(JSON.stringify(calc));
    const disposals = rows(files['disposals.csv']!).filter((row) => row.asset === 'TRACE');
    const lines = rows(files['form-8949-ledger-lines.csv']!).filter(
      (row) => row.description === '1 TRACE',
    );
    expect(
      lines.map(({ part, proceeds, costBasis, gain }) => [part, proceeds, costBasis, gain]),
    ).toEqual([
      ['II', '15.56', '12.35', '3.21'],
      ['I', '15.56', '20.57', '-5.01'],
    ]);
    expect(lines.map((line) => line.disposalId)).toEqual(disposals.map((d) => d.id));
    expect(disposals[0]!.id).not.toBe(disposals[1]!.id);
    expect(disposals[0]!.eventId).toBe(disposals[1]!.eventId);
  });
  it('distinguishes an empty US ledger schedule from an older report without one', async () => {
    const calc: Calculation = JSON.parse(fixture);
    if (calc.summary.model !== 'us_capital_gains') throw new Error('Wrong fixture');
    calc.summary.form8949 = [];
    const empty = await unpack(JSON.stringify(calc));
    expect(rows(empty['form-8949-ledger-lines.csv']!)).toEqual([]);
    expect(empty['form-8949-ledger-lines.csv']).toContain('disposalId,part,description');
    delete calc.summary.form8949;
    const older = await unpack(JSON.stringify(calc));
    expect(older['form-8949-ledger-lines.csv']).toBeUndefined();
    expect(older['README.txt']).not.toContain('form-8949-ledger-lines.csv');
  });
  it('exports annual and moving inputs by disposal, keeping older and uncovered rows distinct', async () => {
    const user = 'average-schedule-user';
    const account = '=wallet,"大阪"';
    const csv = [
      'timestamp,type,sent_asset,sent_quantity,received_asset,received_quantity,id',
      '2025-12-01T00:00:00Z,trade,JPY,600,TRAIL,2,carry',
      '2026-01-02T00:00:00Z,trade,JPY,600,TRAIL,1,buy',
      '2026-02-01T00:00:00Z,trade,TRAIL,1.25,JPY,1000,sell',
      '2026-08-01T00:00:00Z,trade,JPY,1000,TRAIL,1,later',
      '2026-10-01T00:00:00Z,trade,TRAIL,3,JPY,2000,oversale',
    ].join('\n');
    await demoBackend.importCsv(user, {
      account,
      filename: 'annual.csv',
      content: new TextEncoder().encode(csv),
      importerId: 'svdt.canonical.v1',
    });
    for (const method of ['TOTAL_AVERAGE', 'MOVING_AVERAGE'] as const) {
      const calc = await demoBackend.calculate(user, {
        jurisdiction: 'jp',
        taxYear: 2026,
        methods: { default: method },
      });
      const [sale, covered, missing] = calc.disposals.filter((d) => d.asset === 'TRAIL');
      expect(missing!.basisShortfall).toBe(true);
      const files = await unpack(JSON.stringify(calc));
      expect(files['form-8949-ledger-lines.csv']).toBeUndefined();
      const schedule = rows(files['average-basis.csv']!).filter((r) => r.asset === 'TRAIL');
      expect(schedule.map((r) => [r.disposalId, r.evidenceStatus])).toEqual([
        [sale!.id, 'recorded'],
        [covered!.id, 'recorded'],
        [missing!.id, 'shortfall'],
      ]);
      expect(schedule[0]).toMatchObject({
        eventId: sale!.eventId,
        quantity: '1.25',
        method,
        currency: 'JPY',
        accountId: "'" + account,
        ...(method === 'TOTAL_AVERAGE'
          ? {
              costBasis: '687.5',
              openingQuantity: '2',
              openingCost: '600',
              acquiredQuantity: '2',
              acquiredCost: '1600',
              unitCost: '550',
              poolQuantity: '',
              poolCost: '',
            }
          : {
              costBasis: '500',
              poolQuantity: '3',
              poolCost: '1200',
              openingQuantity: '',
              openingCost: '',
              acquiredQuantity: '',
              acquiredCost: '',
              unitCost: '',
            }),
      });
      expect(schedule[2]).toMatchObject({
        quantity: '0.25',
        costBasis: '0',
        poolCost: '',
        openingCost: '',
        unitCost: '',
      });
      delete sale!.averageBasis;
      const legacy = await unpack(JSON.stringify(calc));
      expect(
        rows(legacy['average-basis.csv']!).find((row) => row.disposalId === sale!.id),
      ).toMatchObject({
        evidenceStatus: 'unrecorded',
        costBasis: sale!.costBasis,
        method,
        unitCost: '',
        poolQuantity: '',
        openingCost: '',
      });
    }
  });

  it('links exact valuation evidence to the reported field and lot-level row', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const sale = calc.disposals[0]!;
    const quote = {
      asset: 'fiat:JPY',
      currency: 'USD',
      timestamp: '2025-06-01T19:00:00+09:00',
      unitPrice: '0.006912345678900',
      source: '=rate,"東京"',
    };
    sale.proceedsSource = {
      kind: 'trade_implied',
      from: { kind: 'converted_event_value', asset: 'ETH', quote },
    };
    sale.sellingCostsSource = {
      kind: 'unit_price_override',
      asset: 'BTC',
      unitPrice: '0.0000043210',
      overrideId: 'edit-42',
    };
    calc.disposals.push({
      ...sale,
      id: sale.id + 'b',
      proceeds: '0',
      proceedsSource: { kind: 'stated_proceeds', overrideId: 'sale-edit' },
    });
    const files = await unpack(JSON.stringify(calc));
    const schedule = rows(files['valuations.csv']!);
    expect(schedule).toHaveLength(4);
    expect(schedule[0]).toMatchObject({
      recordId: sale.id,
      eventId: sale.eventId,
      field: 'proceeds',
      asset: sale.asset,
      amount: sale.proceeds,
      currency: 'USD',
      sourceKind: 'trade_implied',
      impliedFromKind: 'converted_event_value',
      valuedAsset: 'ETH',
      quoteAsset: 'fiat:JPY',
      provider: "'" + quote.source,
      quotedAt: quote.timestamp,
      unitPrice: quote.unitPrice,
      unitPriceCurrency: 'USD',
      overrideId: '',
    });
    expect(schedule[1]).toMatchObject({
      field: 'sellingCosts',
      sourceKind: 'unit_price_override',
      overrideId: 'edit-42',
      unitPrice: '0.0000043210',
      unitPriceCurrency: 'USD',
      provider: '',
      quotedAt: '',
    });
    expect(schedule[2]).toMatchObject({
      recordId: sale.id + 'b',
      eventId: sale.eventId,
      sourceKind: 'stated_proceeds',
      overrideId: 'sale-edit',
      amount: '0',
      unitPrice: '',
    });
    expect(files['calculation.json']).toBe(JSON.stringify(calc));
  });

  it('keeps an amount available when a saved trade-implied source omits its other leg', async () => {
    const report = JSON.parse(fixture);
    report.disposals[0].proceedsSource = { kind: 'trade_implied' };
    const json = JSON.stringify(report);
    const source = report.disposals[0].proceedsSource;
    expect(describeValuation(source, 'en', 'USD')).toContain('unrecorded');
    expect(describeValuation(source, 'ja', 'USD')).toContain('未記録');
    const files = await unpack(json);
    expect(files['calculation.json']).toBe(json);
    expect(rows(files['valuations.csv']!)[0]).toMatchObject({
      amount: report.disposals[0].proceeds,
      sourceKind: 'trade_implied',
      impliedFromKind: '',
      unitPrice: '',
      quotedAt: '',
    });
  });

  it('distinguishes absent legacy evidence from an explicit zero valuation', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const sale = calc.disposals[0]!;
    delete sale.proceedsSource;
    const income = {
      id: 'reward',
      eventId: 'deposit',
      accountId: 'broker',
      asset: 'BTC',
      incomeType: 'staking',
      quantity: '1',
      receivedAt: sale.disposedAt,
      value: '0',
      taxable: true,
      ruleRefs: [],
    };
    calc.income = [
      { ...income, valueSource: { kind: 'missing_price' } },
      { ...income, id: 'receipt', taxable: false, valueSource: { kind: 'non_taxable' } },
    ];
    const schedule = rows((await unpack(JSON.stringify(calc)))['valuations.csv']!);
    expect(schedule.map((r) => [r.recordId, r.field, r.sourceKind, r.amount])).toEqual([
      [sale.id, 'proceeds', 'unrecorded', sale.proceeds],
      [sale.id, 'sellingCosts', 'unrecorded', '0'],
      ['reward', 'incomeValue', 'missing_price', '0'],
      ['receipt', 'incomeValue', 'non_taxable', '0'],
    ]);
  });
  it('packages only the selected statement, including review reasons and missing ledger sales', async () => {
    const calc = await demoBackend.calculate('broker-review', {
      jurisdiction: 'us',
      taxYear: 2025,
      brokerStatementId: sampleStatementId,
    });
    const comparison = calc.reconciliation!;
    expect(comparison.statementId).toBe(sampleStatementId);
    const statement = await demoBackend.getStatement('broker-review', sampleStatementId);
    const archive = await unpack(JSON.stringify(calc), true, statement);
    expect(JSON.parse(archive['broker-statement.json']!)).toEqual(statement);
    expect(archive['README.txt']).toContain('report check-broker-statement');
    expect(rows(archive['broker-source-lines.csv']!)[0]).toMatchObject({
      sourceLine: '2',
      proceeds: '5500',
      costBasis: '4700',
    });
    expect(() =>
      accountantPackage(JSON.stringify(calc), true, { ...statement, id: 'unrelated' }),
    ).toThrow(/does not match/);
    expect(rows(archive['broker-comparison.csv']!)).toHaveLength(comparison.lines.length);
    expect(
      rows(archive['broker-comparison.csv']!).some((row) =>
        JSON.parse(row.statuses!).includes('not_in_engine'),
      ),
    ).toBe(true);
    const entries = rows(archive['draft-8949-worksheet.csv']!);
    expect(entries).toContainEqual(
      expect.objectContaining({
        sourceLine: '3',
        status: 'needs_review',
        reason: 'unresolved_match',
        proceeds: '',
        gain: '',
      }),
    );
    expect(rows(archive['unpaired-disposals.csv']!)).toHaveLength(
      comparison.unpairedDisposals.length,
    );
    const columns = {
      box: 'G',
      description: 'example',
      dateAcquired: '2025-01-10',
      dateSold: '2025-06-01',
      proceeds: '5500.00',
      costBasis: '4700.00',
      adjustmentCode: 'B',
      adjustment: '-100.00',
      gain: '700.00',
    } as const;
    comparison.form8949Worksheet = {
      status: 'available',
      entries: [
        { sourceLine: 2, status: 'verify_basis_correction', columns },
        { sourceLine: 3, status: 'needs_review', reason: 'unresolved_match' },
      ],
    };
    const proposal = await unpack(JSON.stringify(calc), true, statement);
    expect(rows(proposal['draft-8949-subtotals.csv']!)).toEqual([
      {
        statementId: sampleStatementId,
        box: 'G',
        status: 'verify_basis_correction',
        rows: '1',
        proceeds: '5500.00',
        costBasis: '4700.00',
        adjustment: '-100.00',
        gain: '700.00',
      },
    ]);
    expect(proposal['README.txt']).toContain('draft-8949-subtotals.csv');
    delete comparison.form8949Worksheet;
    const older = await unpack(JSON.stringify(calc));
    expect(older['draft-8949-worksheet.csv']).toBeUndefined();
    expect(older['draft-8949-subtotals.csv']).toBeUndefined();
    expect(older['README.txt']).not.toContain('draft-8949-subtotals.csv');
    expect(older['broker-comparison.csv']).toBe(archive['broker-comparison.csv']);
  });
  it('includes draft amounts only for confirmed account-wide sales', async () => {
    const calc: Calculation = JSON.parse(fixture);
    calc.unreportedSalesWorksheet = {
      accountName: 'broker',
      statementIds: [],
      entries: [
        { disposalId: 'a', status: 'awaiting_confirmation', reviewKey: 'key' },
        { disposalId: 'b', status: 'needs_review', reason: 'statement_match' },
        { disposalId: 'c', status: 'reported' },
        {
          disposalId: 'd',
          status: 'draft',
          columns: {
            box: 'I',
            description: '1 BTC',
            dateAcquired: '2025-01-01',
            dateSold: '2025-05-01',
            proceeds: '112.01',
            costBasis: '150.00',
            gain: '-37.99',
            adjustmentCode: null,
            adjustment: null,
          },
        },
      ],
    };
    const files = await unpack(JSON.stringify(calc));
    expect(rows(files['unreported-draft-totals.csv']!)).toEqual([
      {
        accountName: 'broker',
        box: 'I',
        rows: '1',
        proceeds: '112.01',
        costBasis: '150.00',
        gain: '-37.99',
      },
    ]);
    expect(files['README.txt']).toContain('unreported-draft-totals.csv');
    expect(files['README.txt']).toContain(
      'report check-report-worksheets "$package_dir" "$expected_report_id"',
    );
    const worksheet = rows(files['unreported-sales-worksheet.csv']!);
    expect(worksheet.map((r) => [r.disposalId, r.status, r.reason, r.box, r.gain])).toEqual([
      ['a', 'awaiting_confirmation', '', '', ''],
      ['b', 'needs_review', 'statement_match', '', ''],
      ['c', 'reported', '', '', ''],
      ['d', 'draft', '', 'I', '-37.99'],
    ]);
    expect(JSON.parse(files['calculation.json']!).unreportedSalesWorksheet).toEqual(
      calc.unreportedSalesWorksheet,
    );
  });
  it('exports current and superseded upload evidence only when it was recorded', async () => {
    const calc: Calculation = JSON.parse(fixture);
    const worksheet = { accountName: 'broker', statementIds: ['current'], entries: [] };
    calc.unreportedSalesWorksheet = worksheet;
    const filename = 'broker-statement-evidence.csv';
    const legacy = await unpack(JSON.stringify(calc));
    expect(legacy[filename]).toBeUndefined();
    expect(legacy['unreported-draft-totals.csv']).toBeUndefined();
    expect(legacy['README.txt']).not.toContain('unreported-draft-totals.csv');
    const evidence = [
      { id: 'old', sha256: 'a'.repeat(64), replacedBy: 'current' },
      { id: 'current', sha256: 'b'.repeat(64), replacedBy: null },
    ];
    calc.unreportedSalesWorksheet = { ...worksheet, statementEvidence: evidence };
    const current = await unpack(JSON.stringify(calc));
    expect(rows(current[filename]!)).toEqual([evidence[0], { ...evidence[1], replacedBy: '' }]);
    expect(current['README.txt']).toContain(filename);
    expect(current['README.txt']).not.toContain('check-report-broker-statement');
    calc.unreportedSalesWorksheet = { ...worksheet, statementIds: [], statementEvidence: [] };
    expect(rows((await unpack(JSON.stringify(calc)))[filename]!)).toEqual([]);
  });
  it('exports Japanese reported totals, staking income and pooled holdings from the engine', async () => {
    const calc = await demoBackend.calculate('accountant-package-test', {
      jurisdiction: 'jp',
      taxYear: 2025,
    });
    if (calc.summary.model !== 'jp_miscellaneous_income') throw new Error('Wrong sample report');
    const files = await unpack(JSON.stringify(calc), true);
    expect(rows(files['summary.csv']!)).toContainEqual({
      field: 'reported.taxableMiscellaneousIncome',
      amount: calc.summary.reported.taxableMiscellaneousIncome,
    });
    expect(rows(files['income.csv']!)).toContainEqual(
      expect.objectContaining({
        eventId: 'demo:coincheck:2',
        incomeType: 'staking',
        value: '25000',
      }),
    );
    expect(rows(files['holdings.csv']!)).toContainEqual(
      expect.objectContaining({ accountId: '', method: 'TOTAL_AVERAGE' }),
    );
    expect(rows(files['valuations.csv']!)).toContainEqual(
      expect.objectContaining({
        eventId: 'demo:coincheck:2',
        field: 'incomeValue',
        currency: 'JPY',
        amount: '25000',
        sourceKind: 'event_value',
      }),
    );
    expect(files['README.txt']).toContain('JPY');
  });
  it('preserves literal names, exact gains, and legacy and demo labels', async () => {
    const calc: Calculation = JSON.parse(fixture);
    delete calc.provenance;
    const sale = calc.disposals[0]!;
    sale.accountId = '=literal,"大阪"\n2';
    sale.gain = '-123456789012345678.000000009';
    const files = await unpack(JSON.stringify(calc), true);
    expect(rows(files['disposals.csv']!)[0]).toMatchObject({
      accountId: "'" + sale.accountId,
      gain: sale.gain,
    });
    expect(files['README.txt']).toContain('Demo / サンプルデータ');
    expect(files['README.txt']).toContain('Report ID: unavailable');
    expect(files['README.txt']).toContain('Offline verification is unavailable');
    expect(files['README.txt']).not.toContain('report verify');
  });
});

it('exports fee sources by expense ID and preserves unknown legacy evidence', async () => {
  const calc: Calculation = JSON.parse(fixture);
  const fee = {
    id: 'fee#0',
    eventId: 'payment',
    asset: 'ETH',
    quantity: '0.25',
    value: '0',
    accountId: 'wallet',
    paidAt: '2025-06-01T00:00:00Z',
    ruleRefs: [],
  };
  calc.expenses = [
    fee,
    { ...fee, id: 'fee#1', valueSource: { kind: 'missing_price' } },
    {
      ...fee,
      id: 'fee#2',
      valueSource: {
        kind: 'unit_price_override',
        asset: 'ETH',
        overrideId: 'explicit-zero',
        unitPrice: '0',
      },
    },
    {
      ...fee,
      id: 'fee#3',
      value: '2.5',
      valueSource: {
        kind: 'price_quote',
        asset: 'ETH',
        quote: {
          asset: 'ETH',
          currency: 'USD',
          unitPrice: '10',
          timestamp: fee.paidAt,
          source: 'Test desk',
        },
      },
    },
  ];
  const json = JSON.stringify(calc);
  const files = await unpack(json);
  expect(files['calculation.json']).toBe(json);
  const fees = rows(files['valuations.csv']!).filter((r) => r.field === 'expenseValue');
  expect(fees.map((r) => r.recordId)).toEqual(rows(files['expenses.csv']!).map((r) => r.id));
  expect(fees).toMatchObject([
    { sourceKind: 'unrecorded', unitPrice: '' },
    { sourceKind: 'missing_price', unitPrice: '' },
    { sourceKind: 'unit_price_override', unitPrice: '0', overrideId: 'explicit-zero' },
    {
      sourceKind: 'price_quote',
      provider: 'Test desk',
      amount: '2.5',
      unitPrice: '10',
      quotedAt: fee.paidAt,
    },
  ]);
});
