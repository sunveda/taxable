import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { SolanaHistory } from '@svdt/importers/solana';
import { FailedFees, feeCalendar } from './failed-fees';

const times = [
  '2025-12-31T14:59:59.000Z',
  '2025-12-31T15:00:00.000Z',
  '2026-01-01T04:59:59.000Z',
  '2026-01-01T05:00:00.000Z',
];

it.each([
  ['Asia/Tokyo', 1],
  ['America/New_York', 3],
  ['UTC', 2],
] as const)('groups fees by the reporting year in %s and preserves source order', (zone, split) => {
  const rows = times.map((timestamp, index) => ({ timestamp, index }));
  const calendar = feeCalendar(rows, zone)!;
  expect(calendar.years).toEqual([2026, 2025]);
  expect(calendar.byYear.get(2025)?.map((r) => r.index)).toEqual(
    rows.slice(0, split).map((r) => r.index),
  );
  expect(calendar.byYear.get(2026)?.map((r) => r.index)).toEqual(
    rows.slice(split).map((r) => r.index),
  );
  expect(calendar.byYear.get(2026)?.[0]?.date).toBe('2026-01-01');
  expect(calendar.all.map((r) => r.timestamp)).toEqual(times);
});

function render(lang: 'en' | 'ja', timeZone: string, excludeFirst = false) {
  const history: SolanaHistory = {
    entries: times.map((timestamp, i) => ({
      signature: 'signature-' + i,
      slot: String(i),
      page: 1,
      row: i + 1,
      timestamp,
      type: 'unknown',
      amount: '',
      fee: '',
      delta: '-0.000005000',
      reason: 'failed',
      ...(i === 0 && excludeFirst ? {} : { failedFeeSol: '0.000005000' }),
    })),
    balanceDifferences: [],
    duplicates: 0,
    excluded: 4,
    csv: '',
    review: '',
  };
  return renderToStaticMarkup(
    createElement(FailedFees, { unit: 'SOL', history, lang, timeZone, save: () => {} }),
  );
}

it('starts with all years and counts only eligible fee rows in each local year', () => {
  const html = render('en', 'Asia/Tokyo');
  expect(html).toContain('All years (4)');
  expect(html).toContain('2025 (1)');
  expect(html).toContain('2026 (3)');
  expect(html).toContain('2025-12-31 15:00:00 UTC');
  expect(html).toContain('2026-01-01');
  const single = render('ja', 'Asia/Tokyo', true);
  expect(single).not.toContain('<select');
  expect(single).not.toContain('signature-0');
  expect(single).toContain('Asia/Tokyo');
  expect(render('ja', 'America/New_York')).toContain('2025年（3件）');
});

it('withholds export if the browser cannot resolve the report time zone', () => {
  const html = render('en', 'No/SuchZone');
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('Download selected fees');
  expect(html).not.toContain('signature-0');
});
