import { expect, it } from 'vitest';
import type { UnreportedWorksheet } from '../../../lib/broker-statements';
import { filterSales } from './sale-filters';

const entries: UnreportedWorksheet['entries'] = [
  { disposalId: 'lot-a', status: 'awaiting_confirmation', reviewKey: 'a' },
  { disposalId: 'lot-b', status: 'reported' },
  { disposalId: 'lot-c', status: 'awaiting_confirmation', reviewKey: 'c' },
  { disposalId: 'lot-d', status: 'needs_review', reason: 'engine_issue' },
  { disposalId: 'missing', status: 'needs_review', reason: 'holding_period' },
];
const disposals = new Map([
  ['lot-a', { asset: 'ETH' }],
  ['lot-b', { asset: 'ETH' }],
  ['lot-c', { asset: 'BTC' }],
  ['lot-d', { asset: 'BTC' }],
]);
const selected = new Set(['a', 'c']);

it('counts the complete worksheet and combines exact assets with review reasons', () => {
  const view = filterSales(entries, disposals, selected, 'engine_issue', 'BTC');
  expect([...view.visible]).toEqual([entries[3]]);
  expect(Object.fromEntries(view.assets)).toEqual({ ETH: 2, BTC: 2 });
  expect(Object.fromEntries(view.counts)).toEqual({
    awaiting_confirmation: 2,
    reported: 1,
    engine_issue: 1,
    holding_period: 1,
  });
  expect(view.hidden).toBe(2);
  expect(view.canConfirm).toBe(false);
  expect(filterSales(entries, disposals, selected, 'engine_issue', 'ETH').visible.size).toBe(0);
  expect([...filterSales(entries, disposals, selected, 'holding_period', '').visible]).toEqual([
    entries[4],
  ]);
});

it('blocks partial confirmation until every checked lot is visible', () => {
  for (const choice of ['', 'selected', 'awaiting_confirmation']) {
    const partial = filterSales(entries, disposals, selected, choice, 'ETH');
    expect(partial.hidden).toBe(1);
    expect(partial.canConfirm).toBe(false);
    const complete = filterSales(entries, disposals, selected, choice, '');
    expect(complete.canConfirm).toBe(true);
    expect(complete.hidden).toBe(0);
    if (choice === 'selected') expect([...complete.visible]).toEqual([entries[0], entries[2]]);
  }
  expect(filterSales(entries, disposals, new Set(), '', '').canConfirm).toBe(false);
  expect(filterSales(entries, disposals, new Set(['stale']), '', '').canConfirm).toBe(false);
  expect([...selected]).toEqual(['a', 'c']);
});

it('groups exact ledger events across statuses without treating missing or similar IDs as matches', () => {
  const id = 'a & #1';
  const events = new Map([
    ['lot-a', { asset: 'ETH', eventId: id }],
    ['lot-b', { asset: 'ETH', eventId: id }],
    ['lot-c', { asset: 'BTC', eventId: id + '0' }],
    ['lot-d', { asset: 'BTC', eventId: '' }],
  ]);
  const view = filterSales(entries, events, selected, '', '', id);
  expect([...view.visible]).toEqual(entries.slice(0, 2));
  expect([...view.lots]).toEqual([
    [id, 2],
    [id + '0', 1],
  ]);
  expect(view.hidden).toBe(1);
  expect(view.canConfirm).toBe(false);
  const narrowed = filterSales(entries, events, selected, 'reported', 'ETH', id);
  expect([...narrowed.visible]).toEqual([entries[1]]);
  expect(narrowed.lots.get(id)).toBe(2);
  expect(narrowed.hidden).toBe(2);
  expect(filterSales(entries, events, selected, '', 'BTC', id).visible.size).toBe(0);
});

it('filters a confirmed box by asset without changing the full draft count', () => {
  const columns = {
    description: 'example',
    dateAcquired: '2024-01-01',
    dateSold: '2025-01-01',
    proceeds: '2',
    costBasis: '1',
    gain: '1',
    adjustment: null,
    adjustmentCode: null,
  };
  const rows: typeof entries = [
    { disposalId: 'lot-a', status: 'draft', columns: { ...columns, box: 'I' } },
    { disposalId: 'lot-b', status: 'draft', columns: { ...columns, box: 'L' } },
    { disposalId: 'lot-c', status: 'draft', columns: { ...columns, box: 'I' } },
    { disposalId: 'lot-d', status: 'reported' },
  ];
  const view = filterSales(rows, disposals, new Set(), 'draft-I', 'ETH');
  expect([...view.visible]).toEqual([rows[0]]);
  expect(view.counts.get('draft')).toBe(3);
  expect([...filterSales(rows, disposals, new Set(), 'draft-L', '').visible]).toEqual([rows[1]]);
  expect(filterSales(rows, disposals, new Set(), 'draft', '').visible.size).toBe(3);
});
