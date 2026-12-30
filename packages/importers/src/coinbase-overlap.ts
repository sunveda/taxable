import { Decimal } from '@svdt/domain';
import { normalizeTicker } from './assets';
import type { FillReview } from './coinbase-fills';
import { findHeaderIndex, parseCsvRecords, tableFromHeader } from './csv';
import { coinbaseCsv, coinbaseDuplicateColumns, comparisonTrade } from './formats/coinbase';

type Match = 'equal' | 'fees' | 'amounts';
type Position = FillReview['rows'][number]['position'];
type Reason = 'extra' | Extract<ReturnType<typeof comparisonTrade>, string>;
type Omission = { reason: Reason; count: number; first: number };
export interface Comparison {
  omissions: Omission[];
  omissionReport: string;
  compared: number;
  omitted: number;
  counts: Record<Match, number>;
  samples: { match: Match; position: Position; line: number }[];
  report: string;
}

// Up to 40 places on either side of the decimal and fewer than 10^8
// records in each bounded input. Never expand a CSV exponent to a string.
const Total = Decimal.clone({ precision: 90 });
function amounts() {
  return { quantity: new Total(0), gross: new Total(0), fee: new Total(0) };
}
function group() {
  return {
    positions: [] as Position[],
    lines: [] as number[],
    fills: amounts(),
    history: amounts(),
    missingFee: false,
  };
}
function key(time: string, asset: string, side: string) {
  return new Date(time).toISOString().split('.')[0] + ' ' + side + ' ' + normalizeTicker(asset);
}

/** Only positions, counts and fixed classifications can leave the worker. */
export function compareHistory(review: FillReview, text: string): Comparison | null {
  const records = parseCsvRecords(text, { strictQuotes: true });
  const index = findHeaderIndex(records, coinbaseCsv.requiredColumns);
  if (index < 0 || records[index]!.fields.length > 100 || records.length > 100000) return null;
  const table = tableFromHeader(records, index);
  if (coinbaseDuplicateColumns(coinbaseCsv.id, table.header).length) return null;
  const groups = new Map<string, ReturnType<typeof group>>();
  for (const row of review.rows) {
    const id = key(row.time, row.asset, row.side);
    const item = groups.get(id) ?? group();
    item.positions.push(row.position);
    item.fills.quantity = item.fills.quantity.plus(row.quantity);
    item.fills.gross = item.fills.gross.plus(row.gross);
    item.fills.fee = item.fills.fee.plus(row.commission);
    groups.set(id, item);
  }
  if (!table.rows.length) return null;
  let compared = 0;
  const reasons = new Map<Reason, Omission>();
  const omittedLines = ['history_line,reason'];
  for (const row of table.rows) {
    const trade = row.hasExtraValues ? 'extra' : comparisonTrade(row.cells);
    if (typeof trade === 'string') {
      const summary = reasons.get(trade) ?? { reason: trade, count: 0, first: row.line };
      summary.count++;
      reasons.set(trade, summary);
      omittedLines.push(row.line + ',' + trade);
      continue;
    }
    compared++;
    const item = groups.get(key(trade.time, trade.asset, trade.side));
    if (!item) continue;
    item.lines.push(row.line);
    item.history.quantity = item.history.quantity.plus(trade.quantity);
    item.history.gross = item.history.gross.plus(trade.gross);
    if (trade.fee) item.history.fee = item.history.fee.plus(trade.fee);
    else item.missingFee = true;
  }
  const counts = { equal: 0, fees: 0, amounts: 0 };
  const samples: Comparison['samples'] = [];
  const report = ['group,comparison,source,file,fill,history_line'];
  let number = 0;
  for (const { positions, lines, fills, history, missingFee } of groups.values()) {
    if (!lines.length) continue;
    const match: Match =
      !fills.quantity.eq(history.quantity) || !fills.gross.eq(history.gross)
        ? 'amounts'
        : missingFee || !fills.fee.eq(history.fee)
          ? 'fees'
          : 'equal';
    counts[match]++;
    number++;
    if (samples.length < 5) samples.push({ match, position: positions[0]!, line: lines[0]! });
    for (const pos of positions)
      report.push([number, match, 'fill', pos.page, pos.row, ''].join(','));
    for (const line of lines) report.push([number, match, 'history', '', '', line].join(','));
  }
  return {
    compared,
    omitted: table.rows.length - compared,
    omissions: [...reasons.values()],
    omissionReport: omittedLines.length > 1 ? omittedLines.join('\r\n') + '\r\n' : '',
    counts,
    samples,
    report: report.join('\r\n') + '\r\n',
  };
}
