import type { BrokerStatementLine, LedgerEvent } from '@svdt/domain';
import { us } from '@svdt/rule-packs';
import { describe, expect, it } from 'vitest';
import { calculate, reconcileBrokerStatement } from '../src';
import { amt, buy, sell, transfer, usd } from './helpers';

const account = 'broker',
  asset = 'BTC';
const purchase = (q: string, n: string, day = '2025-01-05', acct = account) =>
  buy(day + 'T12:00:00Z', acct, amt(q, asset), usd(n));
const sale = (q: string, n: string, at = '2025-06-02T01:00:00Z', acct = account, fee = '0') =>
  sell(at, acct, amt(q, asset), usd(n), usd(fee));
const row = (
  sourceLine: number,
  overrides: Partial<BrokerStatementLine> = {},
): BrokerStatementLine => ({
  sourceLine,
  asset,
  kind: 'sale',
  dateSold: '2025-06-01',
  dateAcquired: null,
  quantity: '1.00',
  proceeds: '150.00',
  costBasis: '100.00',
  coverage: 'covered',
  basisReported: true,
  ...overrides,
});
function run(events: LedgerEvent[], lines: BrokerStatementLine[]) {
  const result = calculate({ rulePack: us, events, taxYear: 2025, timeZone: 'America/New_York' });
  return reconcileBrokerStatement(result, account, lines);
}

describe('1099-DA statement comparisons', () => {
  it('adds lot allocations within one sale and compares net proceeds using the report timezone', () => {
    const events = [
      purchase('0.2', '20'),
      purchase('0.8', '80', '2025-02-06'),
      sale('1', '151', undefined, account, '1'),
      purchase('1', '1', undefined, 'other'),
      sale('1', '3', undefined, 'other'),
    ];
    const { lines, unpairedDisposals } = run(events, [row(2)]);
    expect(lines[0]).toMatchObject({
      statuses: ['matched'],
      engineBasis: '100',
      engineProceeds: '150',
      proceedsDifference: '0',
      basisDifference: '0',
    });
    expect(lines[0]!.disposalIds).toHaveLength(2);
    expect(unpairedDisposals).toEqual([]);
    const byLot = run(events, [
      row(2, { quantity: '0.2', proceeds: '30', costBasis: '20', dateAcquired: '2025-01-05' }),
      row(3, { quantity: '0.8', proceeds: '120', costBasis: '80', dateAcquired: '2025-02-06' }),
    ]);
    expect(byLot.lines.map((l) => l.statuses)).toEqual([['matched'], ['matched']]);
    expect(byLot.lines[0]!.disposalIds).not.toEqual(byLot.lines[1]!.disposalIds);
  });
  it('shows both signed differences, retaining blank basis and the inclusive cent boundary', () => {
    const events = [purchase('1', '100'), sale('1', '150')];
    expect(
      run(events, [row(2, { proceeds: '150.01', costBasis: '99.99' })]).lines[0]?.statuses,
    ).toEqual(['matched']);
    expect(run(events, [row(2, { proceeds: '150.011', costBasis: '0' })]).lines[0]).toMatchObject({
      statuses: ['proceeds_mismatch', 'basis_mismatch'],
      proceedsDifference: '0.011',
      basisDifference: '-100',
    });
    expect(
      run(events, [row(2, { costBasis: null, coverage: 'noncovered' })]).lines[0],
    ).toMatchObject({ statuses: ['basis_missing_noncovered'], basisDifference: null });
    expect(
      run(events, [row(2, { costBasis: null, coverage: 'unknown' })]).lines[0]?.statuses,
    ).toEqual(['basis_not_provided']);
  });
  it('reserves equally plausible sales and still matches a different amount that same day', () => {
    const events = [
      purchase('3', '300'),
      sale('1', '150.00'),
      sale('1', '150.01'),
      sale('1', '200'),
    ];
    const lines = [row(2), row(3, { proceeds: '200' })];
    const a = run(events, lines);
    expect(a.lines.map((l) => l.statuses)).toEqual([['needs_review'], ['matched']]);
    expect(a.unpairedDisposals.map((d) => d.status)).toEqual(['needs_review', 'needs_review']);
    const b = run(events, [...lines].reverse());
    expect(b.lines).toEqual([...a.lines].reverse());
    expect(b.unpairedDisposals).toEqual(a.unpairedDisposals);
  });
  it('pairs an exact amount first and flags a unique remaining discrepancy', () => {
    const events = [purchase('2', '200'), sale('1', '150'), sale('1', '200')];
    const rows = [row(2), row(3, { proceeds: '198' })];
    const report = run(events, rows);
    expect(report.lines.map((l) => l.statuses)).toEqual([['matched'], ['proceeds_mismatch']]);
    expect(report.lines[1]?.proceedsDifference).toBe('-2');
    expect(report.unpairedDisposals).toEqual([]);
    expect(run(events, [...rows].reverse()).lines).toEqual([...report.lines].reverse());
  });
  it('never assigns a lot twice, including when whole-sale and lot-specific claims overlap', () => {
    const result = run(
      [purchase('0.3', '30'), purchase('0.7', '70', '2025-02-06'), sale('1', '150')],
      [row(2), row(3, { quantity: '0.3', proceeds: '45', costBasis: '30' })],
    );
    expect(
      result.lines.every((l) => l.statuses.includes('needs_review') && l.disposalIds.length === 0),
    ).toBe(true);
    expect(result.unpairedDisposals.map((d) => d.status)).toEqual(['needs_review', 'needs_review']);
  });
  it('keeps aggregates and unsupported splits for review and identifies genuinely absent rows', () => {
    const events = [
      purchase('3', '300'),
      sale('1', '150'),
      sale('1', '390', '2025-07-01T12:00:00Z'),
    ];
    const a = run(events, [row(2, { quantity: '0.4' }), row(3, { asset: 'SOL' })]);
    expect(a.lines.map((l) => l.statuses)).toEqual([['needs_review'], ['not_in_engine']]);
    expect(a.unpairedDisposals.map((d) => d.status)).toEqual(['needs_review', 'not_on_form']);
    const b = run(events, [row(2, { kind: 'aggregate', dateSold: null })]);
    expect(b.lines[0]?.statuses).toEqual(['aggregate_review']);
    expect(b.unpairedDisposals.map((d) => d.status)).toEqual(['needs_review', 'needs_review']);
  });
  it('marks provisional zero basis, including after a transfer between accounts', () => {
    const deposit: LedgerEvent = {
      kind: 'external_deposit',
      id: 'in',
      timestamp: '2024-01-04T12:00:00Z',
      accountId: 'wallet',
      received: amt('1', asset),
    };
    const events = [
      deposit,
      transfer('2025-01-03T12:00:00Z', 'wallet', account, asset, '1'),
      sale('1', '150'),
    ];
    expect(run(events, [row(2, { costBasis: '0' })]).lines[0]?.statuses).toContain('engine_issue');
    expect(run([sale('1', '150')], [row(2, { costBasis: '0' })]).lines[0]?.statuses).toContain(
      'engine_issue',
    );
  });
});
