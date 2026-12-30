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
    warnings: parsed.warnings.map(({ line, code }) => ({ line, code })),
    events: eventShapes(parsed.events),
    chronology: chronology(parsed.events),
    pairs: parsed.stakingPairs ?? [],
    unmatched: parsed.unmatchedStaking ?? [],
  };
}

// A targeted local review aid. Free text in unrecognized columns, partial copies,
// dates and amounts still need independent review before sharing a fixture.
const reviewHeadings = new Set([
  'id',
  'txid',
  'refid',
  'notes',
  'address',
  'memo',
  'email',
  'accountid',
  'orderid',
  'transactionid',
  '注文id',
  '取引id',
  '備考',
  '送付元アドレス',
  '送付先アドレス',
  '登録番号',
  '社名',
]);

function normalizedCell(value: string) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

type Fixture = NonNullable<ReturnType<typeof inspect>>;

function retainedValues(original: Fixture, candidate: Fixture, extra: ReadonlySet<number>) {
  const columns = original.records[original.index]!.fields.map(
    (name, index) =>
      extra.has(index + 1) || reviewHeadings.has(normalizedCell(name).replace(/[ _-]/g, '')),
  );
  const values = new Map<string, { originalLine: number; originalColumn: number }>();
  let checkedCells = 0;
  for (const [index, record] of original.records.entries()) {
    if (index === original.index) continue;
    for (const [column, field] of record.fields.entries()) {
      if (index > original.index && !columns[column]) continue;
      const value = normalizedCell(field);
      if (!value) continue;
      checkedCells++;
      if (!values.has(value))
        values.set(value, { originalLine: record.line, originalColumn: column + 1 });
    }
  }
  // Search every candidate column, including ignored fields and rows with warnings.
  let retainedCells = 0;
  let first;
  for (const [index, record] of candidate.records.entries()) {
    if (index === candidate.index) continue;
    for (const [column, field] of record.fields.entries()) {
      const source = values.get(normalizedCell(field));
      if (!source) continue;
      retainedCells++;
      first ??= { ...source, candidateLine: record.line, candidateColumn: column + 1 };
    }
  }
  return { checkedCells, retainedCells, first };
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
function firstDifference(a: readonly unknown[], b: readonly unknown[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (!equal(a[i], b[i])) return i;
  }
  return a.length === b.length ? -1 : Math.min(a.length, b.length);
}

// Only recognized line references from the importer, never pass through arbitrary source text.
function eventLines(source?: string) {
  if (!source || !/^lines? [1-9]\d*(?:,[1-9]\d*)*$/.test(source)) return;
  return source
    .slice(source.indexOf(' ') + 1)
    .split(',')
    .map(Number);
}

type Position = {
  record?: number;
  originalLine?: number | undefined;
  candidateLine?: number | undefined;
  column?: number;
  originalRecords?: number;
  candidateRecords?: number;
  warning?: number;
  event?: number;
  pair?: number;
  unmatched?: number;
  originalLines?: number[] | undefined;
  candidateLines?: number[] | undefined;
  relatedEvent?: number;
  relatedLines?: number[] | undefined;
};

// The public receipt must never contain a path, source value, importer message or exception.
export function compareFixture(
  original: Uint8Array,
  candidate: Uint8Array,
  {
    locate = false,
    checkRedaction = false,
    reviewColumns,
  }: {
    locate?: boolean;
    checkRedaction?: boolean;
    reviewColumns?: readonly number[];
  } = {},
) {
  function different(reason: Difference, at?: Position) {
    return { status: 'different', reason, ...(locate && at ? { at } : {}) } as const;
  }
  const invalid = { status: 'invalid' } as const;
  try {
    const a = inspect(original),
      b = inspect(candidate);
    if (!a || !b) return invalid;
    const extra = new Set(reviewColumns);
    if (
      reviewColumns !== undefined &&
      (!checkRedaction ||
        !extra.size ||
        extra.size !== reviewColumns.length ||
        reviewColumns.some(
          (n) => !Number.isSafeInteger(n) || n < 1 || n > a.records[a.index]!.fields.length,
        ))
    )
      return invalid;
    if (a.importer !== b.importer) return different('importer');
    if (a.encoding !== b.encoding) return different('encoding');
    const header = a.records[a.index]!,
      otherHeader = b.records[b.index]!;
    const column = firstDifference(header.fields, otherHeader.fields);
    const headerLines = { originalLine: header.line, candidateLine: otherHeader.line };
    if (column >= 0) return different('header', { ...headerLines, column: column + 1 });
    if (a.index !== b.index) return different('layout', headerLines);
    if (a.records.length !== b.records.length)
      return different('layout', {
        originalRecords: a.records.length,
        candidateRecords: b.records.length,
      });
    let changed = false;
    for (const [i, record] of a.records.entries()) {
      const other = b.records[i]!;
      const position = { record: i + 1, originalLine: record.line, candidateLine: other.line };
      if (record.line !== other.line) return different('layout', position);
      if (record.fields.length !== other.fields.length)
        return different('layout', {
          ...position,
          column: 1 + Math.min(record.fields.length, other.fields.length),
        });
      for (const [column, value] of record.fields.entries()) {
        const replacement = other.fields[column]!;
        if (!!value.trim() !== !!replacement.trim())
          return different('layout', { ...position, column: column + 1 });
        if (i > a.index && value.trim() !== replacement.trim()) changed = true;
      }
    }
    if (!changed) return invalid;
    const warning = firstDifference(a.warnings, b.warnings);
    if (warning >= 0)
      return different('warnings', {
        warning: warning + 1,
        originalLine: a.warnings[warning]?.line ?? undefined,
        candidateLine: b.warnings[warning]?.line ?? undefined,
      });
    const pair = firstDifference(a.pairs, b.pairs);
    if (pair >= 0) {
      const left = a.pairs[pair],
        right = b.pairs[pair];
      return different('staking', {
        pair: pair + 1,
        originalLines: left && [left.spotLine, left.stakingLine],
        candidateLines: right && [right.spotLine, right.stakingLine],
      });
    }
    const unmatched = firstDifference(a.unmatched, b.unmatched);
    if (unmatched >= 0)
      return different('staking', {
        unmatched: unmatched + 1,
        originalLine: a.unmatched[unmatched]?.stakingLine,
        candidateLine: b.unmatched[unmatched]?.stakingLine,
      });
    const event = firstDifference(a.events, b.events);
    if (event >= 0)
      return different('events', {
        event: event + 1,
        originalLines: eventLines(a.events[event]?.source),
        candidateLines: eventLines(b.events[event]?.source),
      });
    const i = firstDifference(a.chronology, b.chronology);
    if (i >= 0) {
      if (!locate) return different('chronology');
      // Equal event shapes guarantee the same source lines on both sides.
      // Compare relative order to find a concrete pair, including newly made or broken ties.
      const related = a.chronology.findIndex(
        (rank, j) =>
          Math.sign(rank - a.chronology[i]!) !== Math.sign(b.chronology[j]! - b.chronology[i]!),
      );
      return different('chronology', {
        event: i + 1,
        originalLines: eventLines(a.events[i]?.source),
        ...(related >= 0 && {
          relatedEvent: related + 1,
          relatedLines: eventLines(a.events[related]?.source),
        }),
      });
    }
    if (!equal(a.stats, b.stats)) return different('counts');
    const scan = checkRedaction ? retainedValues(a, b, extra) : undefined;
    if (scan?.retainedCells) {
      return {
        status: 'review_required',
        checkedCells: scan.checkedCells,
        retainedCells: scan.retainedCells,
        privacyReviewed: false,
        ...(locate && { at: scan.first }),
      } as const;
    }
    return {
      status: 'structure_match',
      ...(scan && { checkedCells: scan.checkedCells, retainedCells: 0 }),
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
