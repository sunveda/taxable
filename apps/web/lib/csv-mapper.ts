import {
  CsvInputError,
  InvalidCsvQuoteError,
  decodeText,
  importCsv,
  isFiatTicker,
  ledgerTextEncoding,
  parseCsvRecords,
  type WarningCode,
} from '@svdt/importers';
import { csvCell } from '@svdt/importers/csv-cell';
import { summarizeImportIssues } from './preview-import';
import { maxImportBytes } from './upload-limits';

// Keep archive-only identifiers and markers out of user mappings.
export const targets = [
  'timestamp',
  'type',
  'account',
  'sent_asset',
  'sent_quantity',
  'received_asset',
  'received_quantity',
  'fee_asset',
  'fee_quantity',
  'value',
  'value_currency',
  'fee_value',
  'fee_value_currency',
  'to_account',
  'income_type',
  'cost_basis',
  'cost_basis_currency',
  'acquired_at',
  'id',
] as const;
const format = 'svdt.csv-mapping.v1';
const known = new Set<string>(targets);

const stakingRequired = ['timestamp', 'received_asset', 'received_quantity'] as const;
export const stakingTargets = [...stakingRequired, 'id'] as const;
export type RewardZone = 'explicit' | 'jst' | 'utc';
export type MappingInput =
  | { file: File; action: 'inspect'; staking?: boolean }
  | { file: File; action: 'load'; recipe: File }
  | {
      file: File;
      action: 'convert';
      choices: string[];
      staking?: { zone: RewardZone; confirmed: true };
    };
type Failure =
  | 'size'
  | 'encoding'
  | 'header'
  | 'empty'
  | 'width'
  | 'quotes'
  | 'choices'
  | 'rewardFile'
  | 'rewardChoices'
  | 'rewardZone'
  | 'rewardValue'
  | 'recipe'
  | 'invalid'
  | 'repeat'
  | 'output'
  | 'failed';
export type MappingResult =
  | {
      kind: 'error';
      reason: Failure;
      line?: number;
      warning?: WarningCode;
      issues?: ReturnType<typeof summarizeImportIssues>;
      widthReport?: { count: number; file: Blob };
    }
  | { kind: 'columns'; headings: string[]; choices: string[]; rows: number; encoding: string }
  | {
      kind: 'ready';
      csv: Blob;
      lineGuide: Blob;
      generatedFees: number;
      generatedIds?: ReturnType<typeof summarizeImportIssues>['generatedIds'];
      recipe: Blob | null;
      imported: number;
      skipped: number;
      events: number;
    };

const required = ['timestamp', 'type'] as const;

export function mappingProgress(choices: readonly string[], staking = false) {
  const pending = choices.filter((choice) => !choice).length;
  const omitted = choices.filter((choice) => choice === 'skip').length;
  return {
    pending,
    omitted,
    mapped: choices.length - pending - omitted,
    firstPending: choices.indexOf(''),
    missing: (staking ? stakingRequired : required).filter((name) => !choices.includes(name)),
  };
}

export function validChoices(
  choices: unknown,
  width: number,
  staking = false,
): choices is string[] {
  if (!Array.isArray(choices) || choices.length !== width) return false;
  const allowed = staking ? new Set<string>(stakingTargets) : known;
  const selected = new Set<string>();
  for (const name of choices) {
    if (name === 'skip') continue;
    if (!allowed.has(name) || selected.has(name)) return false;
    selected.add(name);
  }
  return (staking ? stakingRequired : required).every((name) => selected.has(name));
}

// Bind a recipe to the ordered headings without storing headings, file names or samples.
async function signature(headings: string[]) {
  if (!globalThis.crypto?.subtle) return null;
  const data = new TextEncoder().encode(JSON.stringify(headings));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function mapCsv(input: MappingInput): Promise<MappingResult> {
  try {
    if (!input.file.size || input.file.size > maxImportBytes)
      return { kind: 'error', reason: 'size' };
    const { text, encoding } = decodeText(new Uint8Array(await input.file.arrayBuffer()));
    if (text.includes('\0') || text.includes('\uFFFD'))
      return { kind: 'error', reason: 'encoding' };
    const [header, ...rows] = parseCsvRecords(text, { strictQuotes: true });
    if (!header || !rows.length) return { kind: 'error', reason: 'empty' };
    const headings = header.fields.map((name) => name.trim());
    const keys = headings.map((name) => name.normalize('NFKC').toLowerCase());
    if (
      keys.length > 64 ||
      keys.some((key) => !key || key.length > 120 || /[\p{Cc}\p{Cf}]/u.test(key)) ||
      new Set(keys).size !== keys.length ||
      keys.includes('ledger_format') ||
      keys.includes('text_encoding')
    )
      return { kind: 'error', reason: 'header', line: header.line };
    const rewards =
      input.action !== 'load' && input.staking !== undefined && input.staking !== false;
    if (
      rewards &&
      (keys.includes('income_type') ||
        (keys.includes('type') && keys.includes('timestamp')) ||
        ['取引種別', '増加数量', '減少数量'].every((key) => keys.includes(key)))
    )
      return { kind: 'error', reason: 'rewardFile', line: header.line };
    const mismatches = rows.filter((row) => row.fields.length !== headings.length);
    if (mismatches.length) {
      const locations = mismatches.map((row) => 'column_count,' + row.line);
      return {
        kind: 'error',
        reason: 'width',
        line: mismatches[0]!.line,
        widthReport: {
          count: locations.length,
          file: new Blob(['issue,source_line\r\n', locations.join('\r\n'), '\r\n'], {
            type: 'text/csv;charset=utf-8',
          }),
        },
      };
    }
    const info = { kind: 'columns' as const, headings, rows: rows.length, encoding };
    if (input.action === 'inspect') {
      return { ...info, choices: headings.map((h) => (!rewards && known.has(h) ? h : '')) };
    }
    const digest = rewards ? null : await signature(headings).catch(() => null);
    if (input.action === 'load') {
      try {
        if (digest && input.recipe.size <= 8192) {
          const saved = JSON.parse(await input.recipe.text());
          if (
            saved?.format === format &&
            saved.header === digest &&
            validChoices(saved.choices, headings.length)
          ) {
            return { ...info, choices: saved.choices };
          }
        }
      } catch {
        /* Do not expose file contents or parser messages. */
      }
      return { kind: 'error', reason: 'recipe' };
    }
    const { choices } = input;
    if (!validChoices(choices, headings.length, rewards))
      return { kind: 'error', reason: rewards ? 'rewardChoices' : 'choices' };
    const preset = input.staking;
    if (
      rewards &&
      (preset?.confirmed !== true || !['explicit', 'jst', 'utc'].includes(preset.zone))
    )
      return { kind: 'error', reason: 'rewardChoices' };
    const indices = targets.map((name) => choices.indexOf(name));
    const lines = [[...targets, 'text_encoding'].join(',')];
    const sourceLines = new Map<number, number>();
    // Abort expansion before constructing an oversized table of sparse rows.
    let characters = lines[0]!.length + 2;
    let nextLine = 2;
    for (const row of rows) {
      // Quote spreadsheet prefixes reversibly using the canonical reader's text marker.
      const cells = indices.map((i) => (i < 0 ? '' : csvCell(row.fields[i]!.trim())));
      if (preset) {
        const read = (name: string) => row.fields[choices.indexOf(name)]?.trim() ?? '';
        const timestamp = read('timestamp');
        if (!/(?:Z|UTC|[+-]\d{2}:?\d{2})$/i.test(timestamp)) {
          if (preset.zone === 'explicit')
            return { kind: 'error', reason: 'rewardZone', line: row.line };
          cells[targets.indexOf('timestamp')] = csvCell(
            timestamp + (preset.zone === 'jst' ? '+09:00' : 'Z'),
          );
        }
        if (
          !/^[A-Za-z][A-Za-z0-9]{0,19}$/.test(read('received_asset')) ||
          isFiatTicker(read('received_asset')) ||
          !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(read('received_quantity')) ||
          (choices.includes('id') && !read('id'))
        )
          return { kind: 'error', reason: 'rewardValue', line: row.line };
        cells[targets.indexOf('type')] = 'income';
        cells[targets.indexOf('income_type')] = 'staking';
      }
      const record = [...cells, ledgerTextEncoding].join(',');
      characters += record.length + 2;
      if (characters > maxImportBytes) return { kind: 'error', reason: 'output' };
      sourceLines.set(nextLine, row.line);
      nextLine += 1 + (record.match(/\r\n|[\r\n]/g)?.length ?? 0);
      lines.push(record);
    }
    const converted = lines.join('\r\n') + '\r\n';
    const csv = new Blob([converted], { type: 'text/csv;charset=utf-8' });
    if (csv.size > maxImportBytes) return { kind: 'error', reason: 'output' };
    const result = importCsv(converted, {
      // No wallet is selected here. Input files cannot contain a NUL, so an
      // explicitly named account can never match this placeholder by accident.
      accountId: '\0preview',
      trackGeneratedIds: true,
      trackUnitConflicts: true,
      importerId: 'svdt.canonical.v1',
    });
    const issues = summarizeImportIssues(result, sourceLines);
    const first = result.warnings[0];
    if (first) {
      const line = first.line === null ? undefined : sourceLines.get(first.line);
      return {
        kind: 'error',
        reason: 'invalid',
        warning: first.code,
        ...(line && { line }),
        issues,
      };
    }
    if (issues.repeats) {
      // Canonical rows arrive in file order. Each group retains its first location.
      const matching = issues.repeatExamples[0]?.line;
      const conflict = issues.conflictExamples[0]?.line;
      const line = matching && conflict ? Math.min(matching, conflict) : (matching ?? conflict);
      return { kind: 'error', reason: 'repeat', ...(line && { line }), issues };
    }
    if (!result.events.length || result.stats.rows !== rows.length)
      return { kind: 'error', reason: 'empty' };
    // The canonical importer emits candidates in file order, with an optional
    // fee immediately after its withdrawal. Only return line numbers and counts.
    const guide = ['source_line,mapped_line,candidate_events,generated_fees'];
    let cursor = 0;
    let skipped = 0;
    let generatedFees = 0;
    for (const [mapped, source] of sourceLines) {
      const ref = 'line ' + mapped;
      const start = cursor;
      while (result.events[cursor]?.sourceRef === ref) cursor++;
      const count = cursor - start;
      if (count === 0) skipped++;
      if (count > 1) {
        if (
          count !== 2 ||
          result.events[start]?.kind !== 'external_withdrawal' ||
          result.events[start + 1]?.kind !== 'fee'
        )
          return { kind: 'error', reason: 'failed' };
        generatedFees++;
      }
      guide.push([source, mapped, count, count === 2 ? 1 : 0].join(','));
    }
    if (
      cursor !== result.events.length ||
      skipped !== result.stats.skipped ||
      cursor - generatedFees !== result.stats.imported
    )
      return { kind: 'error', reason: 'failed' };
    return {
      kind: 'ready',
      generatedFees,
      ...(issues.generatedIds && { generatedIds: issues.generatedIds }),
      lineGuide: new Blob([guide.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
      csv,
      recipe: digest
        ? new Blob([JSON.stringify({ format, header: digest, choices })], {
            type: 'application/json',
          })
        : null,
      imported: result.stats.imported,
      skipped: result.stats.skipped,
      events: result.events.length,
    };
  } catch (error) {
    if (error instanceof CsvInputError || error instanceof InvalidCsvQuoteError)
      return { kind: 'error', reason: 'quotes', line: error.line };
    return { kind: 'error', reason: 'failed' };
  }
}
