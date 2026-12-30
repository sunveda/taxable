import type { WorkbookLocations } from './workbook-locations';
import { importSourceLine as startLine } from '@svdt/domain';
import {
  AmbiguousFormatError,
  CsvInputError,
  UnknownFormatError,
  csvImporters,
  decodeText,
  importCsv,
  savedWarningCsv,
  type ImportResult,
  type WarningCode,
} from '@svdt/importers';
import { parseInstant } from '@svdt/domain';
import { canonicalJson } from '@svdt/tax-engine/report-provenance';
import { importAccount, maxImportBytes } from './upload-limits';

export interface PreviousFile {
  accountName: string;
  importerId: string;
  sha256?: string;
}

interface FileMatches {
  same: number[];
  other: number[];
  unchecked: number;
}

// Compare original bytes, before decoding. Never send the new file or its digest
// outside the worker. The page resolves matching indices against the same snapshot.
async function compareFile(
  bytes: ArrayBuffer,
  history: readonly PreviousFile[] | null,
  account: string,
  format: string,
): Promise<FileMatches | null> {
  if (!history) return null;
  const result: FileMatches = { same: [], other: [], unchecked: 0 };
  if (!history.length) return result;
  try {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    for (const [index, row] of history.entries()) {
      if (typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) {
        result.unchecked++;
      } else if (row.sha256 === sha256) {
        if (row.accountName === account && row.importerId === format) {
          result.same.push(index);
        } else result.other.push(index);
      }
    }
    return result;
  } catch {
    // Some browsers can parse local files without providing Web Crypto.
    return null;
  }
}

export interface PreviewInput {
  earlierFile?: File;
  history?: readonly PreviousFile[] | null;
  file: File | null;
  account: string;
  importerId: string;
}

interface WarningGroup {
  code: WarningCode;
  count: number;
  examples: (number | null)[];
  file: Blob;
}

// Partition once in the worker. Only bounded examples and the redacted CSV cross
// the worker boundary, even when a group contains thousands of warnings.
export function previewWarningGroups(warnings: ImportResult['warnings']): WarningGroup[] {
  const groups = new Map<WarningCode, ImportResult['warnings']>();
  for (const warning of warnings) {
    const group = groups.get(warning.code);
    if (group) group.push(warning);
    else groups.set(warning.code, [warning]);
  }
  return Array.from(groups, ([code, items]) => {
    const examples: WarningGroup['examples'] = [];
    for (const { line } of items) {
      if (!examples.includes(line)) examples.push(line);
      if (examples.length === 5) break;
    }
    return {
      code,
      count: items.length,
      examples,
      file: new Blob([savedWarningCsv(items)], { type: 'text/csv;charset=utf-8' }),
    };
  });
}

interface RepeatLocation {
  line: number | null;
  firstLine: number | null;
}

// Keep this allowlist independent of the parser. Unknown keys must never
// become text in the preview, including fields added by a future importer.
const fieldLabels = {
  timestamp: 'timestamp',
  kind: 'kind',
  incomeType: 'incomeType',
  accountId: 'account',
  fromAccountId: 'account',
  toAccountId: 'account',
  asset: 'asset',
  quantity: 'quantity',
  fee: 'fee',
  costBasis: 'costBasis',
  acquiredAt: 'acquiredAt',
} as const;
type DifferenceField =
  | (typeof fieldLabels)[keyof typeof fieldLabels]
  | 'sent'
  | 'received'
  | 'sentAsset'
  | 'sentQuantity'
  | 'sentValue'
  | 'receivedAsset'
  | 'receivedQuantity'
  | 'receivedValue'
  | 'other';
interface DifferenceGroup {
  field: DifferenceField;
  count: number;
  examples: RepeatLocation[];
}

type Candidate = ImportResult['events'][number];

function differentKeys(left: object, right: object) {
  const a: Record<string, unknown> = { ...left };
  const b: Record<string, unknown> = { ...right };
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter(
    (key) => a[key] !== b[key] && canonicalJson(a[key]) !== canonicalJson(b[key]),
  );
}

type Comparable = Candidate & { sent?: object; received?: object };
function pairedCandidates(events: Candidate[], paired?: ReadonlySet<number>) {
  const fees = new Map<Candidate, Candidate>();
  for (const index of paired ?? []) fees.set(events[index]!, events[index + 1]!);
  return fees;
}

function changedFields(
  before: Comparable,
  after: Comparable,
  fees?: ReadonlyMap<Candidate, Candidate>,
) {
  const fields = new Set<DifferenceField>();
  // The generated fee is a separate event. When only one withdrawal has
  // a fee there is no repeated fee ID to show that the source rows differ.
  if (fees && fees.has(before) !== fees.has(after)) fields.add('fee');
  for (const key of differentKeys(before, after)) {
    if (key === 'sourceRef' || key === 'id') continue;
    if (key === 'sent' || key === 'received') {
      const a = before[key];
      const b = after[key];
      if (!a || !b) fields.add(key);
      else
        for (const part of differentKeys(a, b)) {
          if (part === 'asset') fields.add(`${key}Asset`);
          else if (part === 'quantity') fields.add(`${key}Quantity`);
          else if (part === 'value') fields.add(`${key}Value`);
          else fields.add('other');
        }
    } else {
      fields.add(
        Object.hasOwn(fieldLabels, key) ? fieldLabels[key as keyof typeof fieldLabels] : 'other',
      );
    }
  }
  return fields;
}

export { startLine };

type ParsedRows = Pick<
  ImportResult,
  | 'events'
  | 'warnings'
  | 'generatedIdRows'
  | 'canonicalSourceRows'
  | 'unitConflicts'
  | 'pairedWithdrawals'
>;

function canonicalRowContents(events: Candidate[], include?: ReadonlyMap<number, unknown>) {
  // Compare whole source rows. A withdrawal and its generated fee are one unit.
  const byLine = new Map<number, object[]>();
  for (const event of events) {
    const line = startLine(event.sourceRef);
    if (line === null || (include && !include.has(line))) continue;
    const { id: _id, sourceRef: _sourceRef, ...details } = event;
    const group = byLine.get(line);
    if (group) group.push(details);
    else byLine.set(line, [details]);
  }
  return byLine;
}

function matchGeneratedRows(parsed: ParsedRows, original: (line: number) => number | null) {
  if (!parsed.generatedIdRows?.length) return {};
  if (!parsed.canonicalSourceRows?.length && parsed.generatedIdRows.length === 1) return {};
  const byLine = canonicalRowContents(parsed.events);
  const first = new Map<string, number>();
  for (const { line } of parsed.canonicalSourceRows ?? []) {
    const group = byLine.get(line);
    if (!group) continue;
    const key = canonicalJson(group);
    if (!first.has(key)) first.set(key, line);
  }
  const firstGenerated = new Map<string, number>();
  const normalizedExamples: RepeatLocation[] = [];
  const normalizedLines = ['source_line,first_equivalent_line'];
  const examples: { line: number; supplied: number }[] = [];
  const lines = ['generated_id_line,first_supplied_id_line'];
  for (const row of parsed.generatedIdRows) {
    const group = byLine.get(row.line);
    if (!group) continue;
    const key = canonicalJson(group);
    // Exact copies already point to the first row with those cells. Compare
    // only the first occurrence of each distinct version to avoid double counting.
    if (row.firstLine === undefined) {
      const earlier = firstGenerated.get(key);
      if (earlier === undefined) firstGenerated.set(key, row.line);
      else {
        const line = original(row.line);
        const firstLine = original(earlier);
        if (line === null || firstLine === null) throw new Error('Missing original CSV line');
        if (normalizedExamples.length < 5) normalizedExamples.push({ line, firstLine });
        normalizedLines.push(line + ',' + firstLine);
      }
    }
    const match = first.get(key);
    if (match === undefined) continue;
    const line = original(row.line),
      supplied = original(match);
    if (line === null || supplied === null) throw new Error('Missing original CSV line');
    if (examples.length < 5) examples.push({ line, supplied });
    lines.push(line + ',' + supplied);
  }
  function pairs<T>(rows: string[], samples: T[]) {
    if (rows.length === 1) return;
    return {
      count: rows.length - 1,
      examples: samples,
      file: new Blob([rows.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
    };
  }
  return {
    identified: pairs(lines, examples),
    normalized: pairs(normalizedLines, normalizedExamples),
  };
}

function generatedIdReport(
  rows: NonNullable<ImportResult['generatedIdRows']>,
  original: (line: number) => number | null,
) {
  const examples: RepeatLocation[] = [];
  const lines = ['source_line,first_matching_line'];
  let repeated = 0;
  for (const row of rows) {
    const line = original(row.line);
    const firstLine = row.firstLine === undefined ? null : original(row.firstLine);
    if (line === null || (row.firstLine !== undefined && firstLine === null))
      throw new Error('Missing original CSV line');
    if (firstLine !== null) {
      repeated++;
      if (examples.length < 5) examples.push({ line, firstLine });
    }
    lines.push(line + ',' + (firstLine ?? ''));
  }
  return {
    count: rows.length,
    repeated,
    examples,
    file: new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
  };
}

function unitConflictReport(
  conflicts: NonNullable<ParsedRows['unitConflicts']>,
  original: (line: number) => number | null,
) {
  // Only importer-defined column names may cross the worker boundary. Never
  // include a mapped source heading, free-text warning, ticker or amount.
  const lines = ['source_line,amount_column,unit_column'];
  for (const { line, pairs } of conflicts) {
    const source = original(line);
    for (const [amount, unit] of pairs) lines.push(`${source ?? ''},${amount},${unit}`);
  }
  return {
    count: conflicts.length,
    examples: conflicts.slice(0, 5).map(({ line, pairs }) => ({ line: original(line), pairs })),
    file: new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
  };
}

export function summarizeImportIssues(
  parsed: ParsedRows,
  sourceLines?: ReadonlyMap<number, number>,
) {
  // The mapper can omit multiline fields. Map both sides of every pair before redaction.
  const original = (line: number | null) =>
    sourceLines && line !== null ? (sourceLines.get(line) ?? null) : line;
  const warnings = sourceLines
    ? parsed.warnings.map(({ code, line }) => ({ code, line: original(line), message: '' }))
    : parsed.warnings;
  return {
    ...(parsed.unitConflicts?.length
      ? { unitConflicts: unitConflictReport(parsed.unitConflicts, original) }
      : {}),
    ...(parsed.generatedIdRows?.length
      ? {
          generatedIds: {
            ...generatedIdReport(parsed.generatedIdRows, original),
            ...matchGeneratedRows(parsed, original),
          },
        }
      : {}),
    ...locateImportIssues(
      {
        events: parsed.events,
        warnings,
        ...(parsed.pairedWithdrawals && { pairedWithdrawals: parsed.pairedWithdrawals }),
      },
      original,
    ),
    warnings: previewWarningGroups(warnings),
  };
}

export function locateImportIssues(
  { events, warnings, pairedWithdrawals }: ParsedRows,
  originalLine: (line: number | null) => number | null = (line) => line,
) {
  const first = new Map<string, Candidate>();
  const differences = new Map<DifferenceField, DifferenceGroup>();
  const conflictExamples: RepeatLocation[] = [];
  const conflicts: string[] = [];
  // Preserve candidate order even when a withdrawal and its fee share both lines.
  const detailParts = ['source_line,first_id_line,changed_fields\r\n'];
  const detailRows: string[] = [];
  const repeatExamples: RepeatLocation[] = [];
  const fees = pairedCandidates(events, pairedWithdrawals);
  const pairRows: string[] = [];
  const pairExamples: {
    line: number | null;
    withdrawalLine?: number | null;
    feeLine?: number | null;
  }[] = [];
  let repeats = 0;
  // Only internal codes and numeric positions leave the worker. Never copy a cell or message.
  const rows = warnings.map(({ code, line }) => `${code},${line ?? ''},`);
  for (const event of events) {
    const line = originalLine(startLine(event.sourceRef));
    const original = first.get(event.id);
    const fee = fees.get(event);
    // One skipped source row can have two different first uses. Keep the
    // first use of both IDs even when an earlier pair was itself skipped.
    if (fee) {
      const firstFee = first.get(fee.id);
      if (original || firstFee) {
        const member = original ? (firstFee ? 'both' : 'withdrawal') : 'fee';
        const withdrawalLine = original ? originalLine(startLine(original.sourceRef)) : null;
        const feeLine = firstFee ? originalLine(startLine(firstFee.sourceRef)) : null;
        pairRows.push([line, member, withdrawalLine, feeLine].join(','));
        if (pairExamples.length < 5)
          pairExamples.push({
            line,
            ...(original && { withdrawalLine }),
            ...(firstFee && { feeLine }),
          });
      }
    }
    if (!original) {
      first.set(event.id, event);
      continue;
    }
    repeats++;
    // Compare parsed fields before the ledger check. Decimal strings stay intact,
    // and source positions can differ even when the transaction is identical.
    const firstLine = originalLine(startLine(original.sourceRef));
    const fields = changedFields(original, event, fees);
    detailRows.push([line, firstLine, [...fields].sort().join('|')].join(',') + '\r\n');
    if (detailRows.length === 2048) {
      detailParts.push(detailRows.join(''));
      detailRows.length = 0;
    }
    if (fields.size) conflicts.push(`${line ?? ''},${firstLine ?? ''}`);
    for (const field of fields) {
      const group: DifferenceGroup = differences.get(field) ?? { field, count: 0, examples: [] };
      group.count++;
      if (group.examples.length < 5) group.examples.push({ line, firstLine });
      differences.set(field, group);
    }
    const examples = fields.size ? conflictExamples : repeatExamples;
    if (examples.length < 5) examples.push({ line, firstLine });
    rows.push(`repeated_id,${line ?? ''},${firstLine ?? ''}`);
  }
  return {
    ...(pairRows.length > 0 && {
      skippedPairs: pairRows.length,
      pairConflicts: {
        examples: pairExamples,
        file: new Blob(
          [
            'source_line,repeated_member,first_withdrawal_id_line,first_fee_id_line\r\n',
            pairRows.join('\r\n'),
            '\r\n',
          ],
          { type: 'text/csv;charset=utf-8' },
        ),
      },
    }),
    repeats,
    repeatExamples,
    conflicts: conflicts.length,
    differences: [...differences.values()],
    conflictExamples,
    repeatDetails: repeats
      ? new Blob([...detailParts, detailRows.join('')], { type: 'text/csv;charset=utf-8' })
      : null,
    conflictFile: conflicts.length
      ? new Blob(['source_line,first_id_line\r\n', conflicts.join('\r\n'), '\r\n'], {
          type: 'text/csv;charset=utf-8',
        })
      : null,
    issueFile: rows.length
      ? new Blob(['issue,source_line,first_id_line\r\n', rows.join('\r\n'), '\r\n'], {
          type: 'text/csv;charset=utf-8',
        })
      : null,
  };
}

type ComparisonStatus = 'unchanged' | 'changed' | 'current_only' | 'earlier_only';

// Derive bounds before removing shared IDs from the comparison index. A later
// repeat must not widen the other file's observed time span.
function observedRange(entries: ReadonlyMap<string, Candidate>) {
  if (!entries.size) return null;
  let start = Infinity;
  let end = -Infinity;
  try {
    for (const event of entries.values()) {
      const time = parseInstant(event.timestamp);
      start = Math.min(start, time);
      end = Math.max(end, time);
    }
    return { start, end };
  } catch {
    return null;
  }
}

function relativeTime(event: Candidate, range: ReturnType<typeof observedRange>) {
  if (!range) return 'unknown';
  try {
    const time = parseInstant(event.timestamp);
    if (time < range.start) return 'before';
    if (time > range.end) return 'after';
    return 'within';
  } catch {
    return 'unknown';
  }
}

// Keep the first candidate and first differing repeat in the worker only.
// An identical repeat must not mask a later disagreement for the same ID.
export function indexForComparison(
  events: Candidate[],
  issueRows?: string[],
  paired?: ReadonlySet<number>,
) {
  const fees = pairedCandidates(events, paired);
  const first = new Map<string, Candidate>();
  const conflicts = new Map<string, Candidate>();
  const repeated = new Set<string>();
  for (const event of events) {
    const original = first.get(event.id);
    if (!original) {
      first.set(event.id, event);
      continue;
    }
    repeated.add(event.id);
    issueRows?.push(
      ['repeated_id', startLine(event.sourceRef), startLine(original.sourceRef)].join(','),
    );
    if (!conflicts.has(event.id) && changedFields(original, event, fees).size)
      conflicts.set(event.id, event);
  }
  return { first, conflicts, repeated };
}

type ExportIndex = ReturnType<typeof indexForComparison>;
type RowOrigin = 'generated' | 'supplied';
type SuppliedRow = NonNullable<ParsedRows['canonicalSourceRows']>[number];

// Require evidence on both sides. A standalone transaction can have the same
// suffix as a generated fee, and ledger exports contain no source-row ownership.
function withdrawalFee(row: SuppliedRow, index: ExportIndex) {
  const parent = index.first.get(row.id);
  if (
    parent?.kind !== 'external_withdrawal' ||
    index.repeated.has(row.id) ||
    startLine(parent.sourceRef) !== row.line
  )
    return;
  const feeId = row.id + ':fee';
  const event = index.first.get(feeId);
  if (!row.generatesFeeEvent) return event ? undefined : null;
  if (event?.kind !== 'fee' || index.repeated.has(feeId) || startLine(event.sourceRef) !== row.line)
    return;
  return event.fee;
}

function withdrawalFeeChanges(
  current: ParsedRows,
  earlier: ParsedRows,
  now: ExportIndex,
  prior: ExportIndex,
) {
  if (!current.canonicalSourceRows?.length || !earlier.canonicalSourceRows?.length) return;
  if (
    !current.canonicalSourceRows.some((row) => row.generatesFeeEvent) &&
    !earlier.canonicalSourceRows.some((row) => row.generatesFeeEvent)
  )
    return;
  const previous = new Map(earlier.canonicalSourceRows.map((row) => [row.id, row]));
  const counts = { added: 0, removed: 0, changed: 0 };
  const examples: { change: keyof typeof counts; current: number; earlier: number }[] = [];
  const lines = ['fee_change,current_line,earlier_line'];
  for (const row of current.canonicalSourceRows) {
    const other = previous.get(row.id);
    if (!other || !(row.generatesFeeEvent || other.generatesFeeEvent)) continue;
    const after = withdrawalFee(row, now);
    const before = withdrawalFee(other, prior);
    if (
      after === undefined ||
      before === undefined ||
      canonicalJson(after) === canonicalJson(before)
    )
      continue;
    const change = after === null ? 'removed' : before === null ? 'added' : 'changed';
    counts[change]++;
    if (examples.length < 5) examples.push({ change, current: row.line, earlier: other.line });
    lines.push([change, row.line, other.line].join(','));
  }
  if (!examples.length) return;
  return {
    counts,
    examples,
    file: new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
  };
}

function unmatchedRows(parsed: ParsedRows, own: ExportIndex, other: ExportIndex) {
  const origins = new Map<number, RowOrigin>();
  for (const { line } of parsed.canonicalSourceRows ?? []) origins.set(line, 'supplied');
  for (const { line } of parsed.generatedIdRows ?? []) origins.set(line, 'generated');
  // Exclude the entire row if even one event (including a fee) has a shared or repeated ID.
  for (const event of parsed.events) {
    if (!own.repeated.has(event.id) && !other.first.has(event.id)) continue;
    const line = startLine(event.sourceRef);
    if (line !== null) origins.delete(line);
  }
  return origins;
}

function differentIdMatches(
  current: ParsedRows,
  earlier: ParsedRows,
  now: ExportIndex,
  prior: ExportIndex,
) {
  if (!current.canonicalSourceRows?.length && !current.generatedIdRows?.length) return;
  const currentRows = unmatchedRows(current, now, prior);
  if (!currentRows.size) return;
  const earlierRows = unmatchedRows(earlier, prior, now);
  if (!earlierRows.size) return;
  const groups = new Map<string, { current: number[]; earlier: number[] }>();
  for (const [line, details] of canonicalRowContents(current.events, currentRows)) {
    const key = canonicalJson(details);
    const group = groups.get(key);
    if (group) group.current.push(line);
    else groups.set(key, { current: [line], earlier: [] });
  }
  for (const [line, details] of canonicalRowContents(earlier.events, earlierRows)) {
    groups.get(canonicalJson(details))?.earlier.push(line);
  }
  // One row per source position, never a cross product of possible matches.
  const lines = ['group,file,source_line,id_source'];
  const examples: {
    current: number;
    earlier: number;
    currentCount: number;
    earlierCount: number;
  }[] = [];
  let count = 0;
  for (const group of groups.values()) {
    if (!group.earlier.length) continue;
    count++;
    if (examples.length < 5)
      examples.push({
        current: group.current[0]!,
        earlier: group.earlier[0]!,
        currentCount: group.current.length,
        earlierCount: group.earlier.length,
      });
    for (const line of group.current)
      lines.push([count, 'current', line, currentRows.get(line)].join(','));
    for (const line of group.earlier)
      lines.push([count, 'earlier', line, earlierRows.get(line)].join(','));
  }
  if (!count) return;
  return {
    count,
    examples,
    file: new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
  };
}

// Only public format metadata and line positions may cross the worker boundary.
// A parser exception can contain a column name from the uploaded file.
function syntaxIssue(cause: CsvInputError) {
  return {
    error:
      cause.code === 'duplicate_csv_column'
        ? 'duplicateColumn'
        : cause.code === 'invalid_csv_quote'
          ? 'invalidQuote'
          : 'unclosedQuote',
    line: cause.line,
  } as const;
}

function matchingFormats(cause: AmbiguousFormatError) {
  return csvImporters
    .filter((format) => cause.matchingImporterIds.includes(format.id))
    .map((format) => format.name);
}

async function compareExports(
  current: ReturnType<typeof importCsv>,
  currentBytes: ArrayBuffer,
  file: File,
  accountId: string,
  importerId: string,
  history: PreviewInput['history'],
) {
  const workbook = file.name?.toLowerCase().endsWith('.xlsx');
  if (!workbook && !file.size) return { error: 'empty' } as const;
  if (!workbook && file.size > maxImportBytes) return { error: 'tooLarge' } as const;
  try {
    let bytes: ArrayBuffer;
    let earlierLocations: WorkbookLocations | undefined;
    if (workbook) {
      const { geminiFormat, prepareGeminiWorkbook } = await import('./gemini-workbook');
      if (current.importer.id !== geminiFormat)
        return { error: 'earlierWorkbook', reason: 'workbookMismatch' } as const;
      if (file.size > maxImportBytes)
        return { error: 'earlierWorkbook', reason: 'workbookSize' } as const;
      const prepared = prepareGeminiWorkbook(new Uint8Array(await file.arrayBuffer()));
      if (!prepared.ok) return { error: 'earlierWorkbook', reason: prepared.error } as const;
      // Compare and look up receipts using exactly what an import would send.
      earlierLocations = prepared.locations;
      bytes = new TextEncoder().encode(prepared.csv).buffer;
    } else bytes = await file.arrayBuffer();
    const original = new Uint8Array(currentBytes);
    const input = new Uint8Array(bytes);
    const identical =
      input.length === original.length && input.every((value, i) => value === original[i]);
    const earlier = identical
      ? current
      : importCsv(decodeText(input).text, {
          accountId,
          trackGeneratedIds: true,
          trackStakingPairs: true,
          ...(importerId ? { importerId } : {}),
        });
    if (earlier.importer.id !== current.importer.id)
      return {
        error: 'format',
        detected: earlier.importer.name,
        expected: current.importer.name,
      } as const;

    // Match the importer's first-candidate rule independently in each file.
    const earlierIssues = [
      'issue,source_line,first_id_line',
      ...earlier.warnings.map(({ code, line }) => [code, line, ''].join(',')),
    ];
    const prior = indexForComparison(earlier.events, earlierIssues, earlier.pairedWithdrawals);
    const now = indexForComparison(current.events, undefined, current.pairedWithdrawals);
    const differentIds = differentIdMatches(current, earlier, now, prior);
    const feeChanges = withdrawalFeeChanges(current, earlier, now, prior);
    const { first: remaining, conflicts: earlierConflicts } = prior;
    const earlierRepeats = earlier.events.length - remaining.size;
    const { first, conflicts: currentConflicts } = now;
    const currentRange = observedRange(first);
    const earlierRange = observedRange(remaining);
    const timing = {
      current_only: { before: 0, within: 0, after: 0, unknown: 0 },
      earlier_only: { before: 0, within: 0, after: 0, unknown: 0 },
    };
    const timingRows = ['comparison,source_line,relative_to_other_file'];
    const conflictRows = [
      'comparison,affected_file,current_line,current_conflict_line,earlier_line,earlier_conflict_line',
    ];
    const affected = { current: 0, earlier: 0, both: 0 };
    const counts = { unchanged: 0, changed: 0, current_only: 0, earlier_only: 0 };
    const rows = ['comparison,current_line,earlier_line,changed_fields'];
    type Pair = { current: number | null; earlier: number | null };
    const examples: (Pair & { fields: DifferenceField[] })[] = [];
    const byField = new Map<DifferenceField, { examples: Pair[]; lines: string[] }>();
    function record(
      status: ComparisonStatus,
      after?: Candidate,
      before?: Candidate,
      fields: DifferenceField[] = [],
    ) {
      counts[status]++;
      const currentLine = startLine(after?.sourceRef);
      const earlierLine = startLine(before?.sourceRef);
      if (status === 'current_only' || status === 'earlier_only') {
        const position = relativeTime(
          (after ?? before)!,
          status === 'current_only' ? earlierRange : currentRange,
        );
        timing[status][position]++;
        timingRows.push([status, currentLine ?? earlierLine, position].join(','));
      }
      const currentConflict = after && currentConflicts.get(after.id);
      const earlierConflict = before && earlierConflicts.get(before.id);
      if (currentConflict || earlierConflict) {
        const side =
          currentConflict && earlierConflict ? 'both' : currentConflict ? 'current' : 'earlier';
        affected[side]++;
        conflictRows.push(
          [
            status,
            side,
            currentLine,
            startLine(currentConflict?.sourceRef),
            earlierLine,
            startLine(earlierConflict?.sourceRef),
          ].join(','),
        );
      }
      if (status === 'changed') {
        const pair = { current: currentLine, earlier: earlierLine };
        if (examples.length < 5) examples.push({ ...pair, fields });
        // changedFields emits each allowlisted label once per ID, including when
        // both sides of a transfer change account. Count beyond the example limit.
        for (const field of fields) {
          let group = byField.get(field);
          if (!group) {
            group = { examples: [], lines: ['changed_field,current_line,earlier_line'] };
            byField.set(field, group);
          }
          if (group.examples.length < 5) group.examples.push(pair);
          group.lines.push([field, currentLine, earlierLine].join(','));
        }
      }
      rows.push([status, currentLine, earlierLine, fields.join('|')].join(','));
    }
    for (const event of first.values()) {
      const previous = remaining.get(event.id);
      if (!previous) record('current_only', event);
      else {
        remaining.delete(event.id);
        const fields = [...changedFields(previous, event)];
        record(fields.length ? 'changed' : 'unchanged', event, previous, fields);
      }
    }
    for (const event of remaining.values()) record('earlier_only', undefined, event);
    const csvFile = (lines: string[]) =>
      new Blob([lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' });
    return {
      identical,
      ...(earlierLocations && { preparedWorkbook: true, earlierLocations }),
      earlierUnmatchedStaking: identical
        ? undefined
        : unmatchedStakingReport(earlier.unmatchedStaking),
      earlierStakingPairs: identical ? undefined : stakingReport(earlier.stakingPairs),
      ...(!identical &&
        history !== undefined && {
          fileMatches: await compareFile(bytes, history, accountId, earlier.importer.id),
        }),
      counts,
      examples,
      timing: timingRows.length > 1 ? { counts: timing, file: csvFile(timingRows) } : null,
      byField: Array.from(byField, ([field, group]) => ({
        field,
        count: group.lines.length - 1,
        examples: group.examples,
        file: csvFile(group.lines),
      })),
      earlierRepeats,
      feeChanges,
      differentIds,
      earlierIssueFile: earlierIssues.length > 1 ? csvFile(earlierIssues) : null,
      conflicts:
        conflictRows.length > 1
          ? {
              affected,
              count: conflictRows.length - 1,
              file: csvFile(conflictRows),
            }
          : null,
      earlierWarnings: earlier.warnings.length,
      earlierSkipped: earlier.stats.skipped,
      file: csvFile(rows),
    };
  } catch (error) {
    if (error instanceof CsvInputError) return syntaxIssue(error);
    if (error instanceof AmbiguousFormatError)
      return {
        error: 'ambiguousFormat',
        matches: matchingFormats(error),
        expected: current.importer.name,
      } as const;
    if (error instanceof UnknownFormatError)
      return {
        error: 'unknownFormat',
        expected: current.importer.name,
        requiredColumns: csvImporters.find((format) => format.id === current.importer.id)!
          .requiredColumns,
      } as const;
    if (workbook) return { error: 'earlierWorkbook', reason: 'workbookInvalid' } as const;
    return { error: 'unreadable' } as const;
  }
}

function unmatchedStakingReport(items: ImportResult['unmatchedStaking']) {
  if (!items?.length) return undefined;
  const rows = items.map(({ direction, stakingLine, reason }) =>
    [direction, stakingLine, reason].join(','),
  );
  return {
    count: items.length,
    examples: items.slice(0, 5),
    file: new Blob(['direction,staking_line,reason\r\n', rows.join('\r\n'), '\r\n'], {
      type: 'text/csv;charset=utf-8',
    }),
  };
}

function stakingReport(pairs: ImportResult['stakingPairs']) {
  if (!pairs?.length) return undefined;
  const rows = pairs.map(({ direction, spotLine, stakingLine }) =>
    [direction, spotLine, stakingLine].join(','),
  );
  return {
    count: pairs.length,
    examples: pairs.slice(0, 5),
    file: new Blob(['direction,spot_line,staking_line\r\n', rows.join('\r\n'), '\r\n'], {
      type: 'text/csv;charset=utf-8',
    }),
  };
}

export type CsvPreview =
  | {
      ok: false;
      error:
        | 'noFile'
        | 'badAccount'
        | 'tooLarge'
        | 'unknownFormat'
        | 'ambiguousFormat'
        | 'duplicateColumn'
        | 'unclosedQuote'
        | 'invalidQuote'
        | 'checkFailed';
      line?: number;
      matches?: string[];
      selected?: { name: string; requiredColumns: readonly string[]; exactColumns?: boolean };
    }
  | ({
      ok: true;
      unmatchedStaking?: ReturnType<typeof unmatchedStakingReport>;
      stakingPairs?: ReturnType<typeof stakingReport>;
      fileMatches?: FileMatches | null;
      comparison?: Awaited<ReturnType<typeof compareExports>>;
      name: string;
      verified: boolean;
      encoding: string;
      stats: { rows: number; imported: number; skipped: number };
      events: number;
    } & ReturnType<typeof summarizeImportIssues>);

// Keep the visible summary bounded and prepare the optional file in the worker.
export async function previewImport({
  file,
  earlierFile,
  account,
  importerId,
  history,
}: PreviewInput): Promise<CsvPreview> {
  if (!file?.size) return { ok: false, error: 'noFile' };
  const accountId = account.trim();
  if (!importAccount.test(accountId)) return { ok: false, error: 'badAccount' };
  if (file.size > maxImportBytes) return { ok: false, error: 'tooLarge' };
  try {
    const bytes = await file.arrayBuffer();
    const { text, encoding } = decodeText(new Uint8Array(bytes));
    const parsed = importCsv(text, {
      accountId,
      trackGeneratedIds: true,
      trackUnitConflicts: true,
      trackStakingPairs: true,
      ...(importerId ? { importerId } : {}),
    });
    return {
      ok: true,
      ...(earlierFile && {
        comparison: await compareExports(
          parsed,
          bytes,
          earlierFile,
          accountId,
          importerId,
          history,
        ),
      }),
      ...(history !== undefined && {
        fileMatches: await compareFile(bytes, history, accountId, parsed.importer.id),
      }),
      name: parsed.importer.name,
      verified: parsed.importer.format.status === 'verified',
      encoding,
      stats: parsed.stats,
      events: parsed.events.length,
      unmatchedStaking: unmatchedStakingReport(parsed.unmatchedStaking),
      stakingPairs: stakingReport(parsed.stakingPairs),
      ...summarizeImportIssues(parsed),
    };
  } catch (cause) {
    return importFailure(cause, importerId);
  }
}

export function importFailure(
  cause: unknown,
  importerId: string,
): Extract<CsvPreview, { ok: false }> {
  if (cause instanceof CsvInputError) return { ok: false, ...syntaxIssue(cause) };
  if (cause instanceof UnknownFormatError) {
    const selected = csvImporters.find((format) => format.id === importerId);
    return {
      ok: false,
      error: 'unknownFormat',
      ...(selected && {
        selected: {
          name: selected.name,
          requiredColumns: selected.requiredColumns,
          ...(selected.exactColumns ? { exactColumns: true } : {}),
        },
      }),
    };
  }
  if (cause instanceof AmbiguousFormatError)
    return {
      ok: false,
      error: 'ambiguousFormat',
      matches: matchingFormats(cause),
    };
  return { ok: false, error: 'checkFailed' };
}
