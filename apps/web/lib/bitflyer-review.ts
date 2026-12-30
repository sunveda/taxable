import type { ExecutionReview } from '@svdt/importers/bitflyer-executions';

export const allExecutions = { page: '', side: '', yen: '', fee: '' };

export function matchingExecutionLines(
  rows: ExecutionReview['rows'],
  filters: typeof allExecutions,
) {
  // The worker has already normalized decimal strings and sorted the CSV.
  // Preserve its original indices even when input pages are interleaved.
  const lines: number[] = [];
  rows.forEach((row, index) => {
    if (filters.page && String(row.page) !== filters.page) return;
    if (filters.side && row.side !== filters.side) return;
    if (filters.yen && (row.gross.includes('.') ? 'fraction' : 'whole') !== filters.yen) return;
    if (filters.fee && (row.commission === '0' ? 'zero' : 'charged') !== filters.fee) return;
    lines.push(index + 2);
  });
  return lines;
}
