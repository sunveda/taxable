import { isDeepStrictEqual as equal } from 'node:util';
import { isFiat, parseInstant, type AssetAmount, type LedgerEvent } from '@svdt/domain';
import {
  csvImporters,
  decodeText,
  findImporterHeaderIndex,
  importCsv,
  parseCsvRecords,
} from '@svdt/importers';

export const maxFixtureBytes = 4 * 1024 * 1024;
const formats = new Set([
  'coinbase.transactions.csv.v2',
  'kraken.ledgers.csv.v1',
  'jp.industry-standard.csv.v1',
  'bitflyer.trade-history.csv.v1',
]);

// Preserve relationships across the whole file without requiring the same IDs or tickers.
function ordinal() {
  const seen = new Map<string, number>();
  return (key: string) => {
    if (!seen.has(key)) seen.set(key, seen.size);
    return seen.get(key)!;
  };
}

function eventShapes(events: LedgerEvent[]) {
  const asset = ordinal(),
    id = ordinal(),
    currency = ordinal();
  function leg(amount: AssetAmount) {
    return [
      isFiat(amount.asset),
      asset(amount.asset),
      amount.value ? currency(amount.value.currency) : null,
    ];
  }
  return events.map((event) => ({
    id: id(event.id),
    kind: event.kind,
    source: event.sourceRef,
    income: event.kind === 'income' ? event.incomeType : null,
    sent: 'sent' in event ? leg(event.sent) : null,
    received: 'received' in event ? leg(event.received) : null,
    fee: 'fee' in event && event.fee ? leg(event.fee) : null,
  }));
}

// Compare ranks at the same millisecond resolution as the ledger.
function chronology(events: LedgerEvent[]) {
  const instants = events.map((event) => parseInstant(event.timestamp));
  const sorted = [...new Set(instants)].sort((a, b) => a - b);
  const ranks = new Map(sorted.map((time, index) => [time, index]));
  return instants.map((time) => ranks.get(time)!);
}

function inspect(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxFixtureBytes) return;
  const { text, encoding } = decodeText(bytes);
  if (text.includes('\ufffd') || text.includes('\0')) return;
  const parsed = importCsv(text, { accountId: 'fixture', trackStakingPairs: true });
  const importer = parsed.importer.id;
  if (!formats.has(importer) || !parsed.events.length) return;
  const records = parseCsvRecords(text, { strictQuotes: true });
  const index = findImporterHeaderIndex(
    records,
    csvImporters.find((format) => format.id === importer)!,
  );
  if (index < 0) return;
  return {
    importer,
    encoding,
    index,
    records,
    stats: parsed.stats,
    warnings: parsed.warnings.map(({ line, code }) => [line, code]),
    events: eventShapes(parsed.events),
    chronology: chronology(parsed.events),
    staking: [parsed.stakingPairs, parsed.unmatchedStaking],
  };
}

type Difference =
  | 'importer'
  | 'encoding'
  | 'header'
  | 'layout'
  | 'warnings'
  | 'events'
  | 'counts'
  | 'staking'
  | 'chronology';
function different(reason: Difference) {
  return { status: 'different', reason } as const;
}

// The public receipt must never contain a path, source value, importer message or exception.
export function compareFixture(original: Uint8Array, candidate: Uint8Array) {
  const invalid = { status: 'invalid' } as const;
  try {
    const a = inspect(original),
      b = inspect(candidate);
    if (!a || !b) return invalid;
    if (a.importer !== b.importer) return different('importer');
    if (a.encoding !== b.encoding) return different('encoding');
    if (!equal(a.records[a.index]!.fields, b.records[b.index]!.fields)) return different('header');
    if (a.index !== b.index || a.records.length !== b.records.length) return different('layout');
    let changed = false;
    for (const [i, record] of a.records.entries()) {
      const other = b.records[i]!;
      if (record.line !== other.line || record.fields.length !== other.fields.length)
        return different('layout');
      for (const [column, value] of record.fields.entries()) {
        const replacement = other.fields[column]!;
        if (!!value.trim() !== !!replacement.trim()) return different('layout');
        if (i > a.index && value.trim() !== replacement.trim()) changed = true;
      }
    }
    if (!changed) return invalid;
    if (!equal(a.warnings, b.warnings)) return different('warnings');
    if (!equal(a.staking, b.staking)) return different('staking');
    if (!equal(a.events, b.events)) return different('events');
    if (!equal(a.chronology, b.chronology)) return different('chronology');
    if (!equal(a.stats, b.stats)) return different('counts');
    return {
      status: 'structure_match',
      importer: a.importer,
      rows: a.stats.rows,
      events: a.events.length,
      warnings: a.warnings.length,
      privacyReviewed: false,
    } as const;
  } catch {
    return invalid;
  }
}
