import { parseInstant } from '@svdt/domain';
import {
  decodeText,
  importCsv,
  explainTransferMatches,
  type UnmatchedReason,
} from '@svdt/importers';
import {
  importFailure,
  indexForComparison,
  startLine,
  type CsvPreview,
  type PreviewInput,
} from './preview-import';
import { importAccount, maxImportBytes } from './upload-limits';

type Side = 'A' | 'B';
export type TransferInput = Record<Side, Pick<PreviewInput, 'file' | 'account' | 'importerId'>>;
type Failure = Extract<CsvPreview, { ok: false }>;
type Problem = 'sameAccount' | 'sameExport' | 'wrongAccount' | 'conflict' | 'sharedId';
type Location = { side: Side; line: number | null };
type Entry = {
  withdrawal?: Location;
  deposit?: Location;
  reason?: UnmatchedReason;
  gap?: boolean;
  early?: boolean;
};
type Competition = {
  kind: 'withdrawal' | 'deposit';
  unmatched: Location;
  eligible: number;
  withdrawal: Location;
  deposit: Location;
};
type FileStats = {
  name: string;
  verified: boolean;
  warnings: number;
  skipped: number;
  repeats: number;
};
type Group = { count: number; examples: Entry[] };
export type TransferPreview =
  | { ok: false; side?: Side; problem: Problem | Failure }
  | {
      ok: true;
      files: Record<Side, FileStats>;
      groups: Record<'matched' | 'withdrawal' | 'deposit' | 'excluded', Group>;
      report: Blob | null;
      competition: { examples: Competition[]; count: number; report: Blob } | null;
    };

function readExport(text: string, input: TransferInput[Side]) {
  const accountId = input.account.trim();
  const parsed = importCsv(text, {
    accountId,
    ...(input.importerId ? { importerId: input.importerId } : {}),
  });
  const { first, conflicts } = indexForComparison(parsed.events);
  if (conflicts.size) return 'conflict';
  for (const event of first.values()) {
    if ('accountId' in event && event.accountId !== accountId) return 'wrongAccount';
  }
  return {
    first,
    stats: {
      name: parsed.importer.name,
      verified: parsed.importer.format.status === 'verified',
      warnings: parsed.warnings.length,
      skipped: parsed.stats.skipped,
      repeats: parsed.events.length - first.size,
    },
  };
}

function group(): Group {
  return { count: 0, examples: [] };
}

type Parsed = Exclude<ReturnType<typeof readExport>, string>;
function summarize(a: Parsed, b: Parsed): TransferPreview {
  const locations = new Map<string, Location>();
  for (const [side, file] of [
    ['A', a],
    ['B', b],
  ] as const) {
    for (const event of file.first.values()) {
      if (locations.has(event.id)) return { ok: false, problem: 'sharedId' };
      locations.set(event.id, { side, line: startLine(event.sourceRef) });
    }
  }
  const { matches, events, reasons, competition } = explainTransferMatches([
    ...a.first.values(),
    ...b.first.values(),
  ]);
  const groups = { matched: group(), withdrawal: group(), deposit: group(), excluded: group() };
  // Only constant labels, counts, source positions and flags may leave the worker.
  const competing: Competition[] = [];
  const trace = [
    'unmatched_kind,unmatched_file,unmatched_line,eligible_count,paired_withdrawal_file,paired_withdrawal_line,paired_deposit_file,paired_deposit_line',
  ];
  const rows = [
    'status,withdrawal_file,withdrawal_line,deposit_file,deposit_line,quantity_gap,deposit_earlier,unmatched_reason',
  ];
  function add(status: keyof typeof groups, entry: Entry) {
    const bucket = groups[status];
    bucket.count++;
    if (bucket.examples.length < 5) bucket.examples.push(entry);
    const { withdrawal: w, deposit: d, gap, early } = entry;
    rows.push([status, w?.side, w?.line, d?.side, d?.line, gap, early, entry.reason].join(','));
  }
  for (const { withdrawalId, depositId, evidence } of matches) {
    add('matched', {
      withdrawal: locations.get(withdrawalId)!,
      deposit: locations.get(depositId)!,
      gap: evidence.feeQuantity !== '0',
      early: parseInstant(evidence.depositedAt) < parseInstant(evidence.withdrawnAt),
    });
  }
  for (const event of events) {
    const alternative = competition.get(event.id);
    if (alternative) {
      const kind = event.kind === 'external_withdrawal' ? 'withdrawal' : 'deposit';
      const unmatched = locations.get(event.id)!;
      const { eligible, withdrawalId, depositId } = alternative;
      const withdrawal = locations.get(withdrawalId)!;
      const deposit = locations.get(depositId)!;
      if (competing.length < 5) competing.push({ kind, unmatched, eligible, withdrawal, deposit });
      trace.push(
        [
          kind,
          unmatched.side,
          unmatched.line,
          eligible,
          withdrawal.side,
          withdrawal.line,
          deposit.side,
          deposit.line,
        ].join(','),
      );
    }
    if (event.kind === 'external_withdrawal')
      add('withdrawal', { withdrawal: locations.get(event.id)!, reason: reasons.get(event.id)! });
    if (event.kind === 'external_deposit')
      add(event.costBasis || event.acquiredAt ? 'excluded' : 'deposit', {
        deposit: locations.get(event.id)!,
        ...(reasons.has(event.id) ? { reason: reasons.get(event.id)! } : {}),
      });
  }
  return {
    ok: true,
    files: { A: a.stats, B: b.stats },
    groups,
    competition: competing.length
      ? {
          examples: competing,
          count: trace.length - 1,
          report: new Blob([trace.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
        }
      : null,
    report:
      rows.length > 1
        ? new Blob([rows.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' })
        : null,
  };
}

export async function previewTransfers(input: TransferInput): Promise<TransferPreview> {
  for (const side of ['A', 'B'] as const) {
    const { file, account } = input[side];
    if (!file?.size) return { ok: false, side, problem: { ok: false, error: 'noFile' } };
    if (file.size > maxImportBytes)
      return { ok: false, side, problem: { ok: false, error: 'tooLarge' } };
    if (!importAccount.test(account.trim()))
      return { ok: false, side, problem: { ok: false, error: 'badAccount' } };
  }
  if (input.A.account.trim() === input.B.account.trim())
    return { ok: false, problem: 'sameAccount' };
  let side: Side = 'A';
  try {
    const read = async (file: File) => decodeText(new Uint8Array(await file.arrayBuffer())).text;
    const normalized = (text: string) => text.replace(/\r\n?/g, '\n').trimEnd();
    const left = await read(input.A.file!);
    const a = readExport(left, input.A);
    if (typeof a === 'string') return { ok: false, side, problem: a };
    side = 'B';
    const right = await read(input.B.file!);
    if (normalized(left) === normalized(right)) return { ok: false, problem: 'sameExport' };
    const b = readExport(right, input.B);
    if (typeof b === 'string') return { ok: false, side, problem: b };
    return summarize(a, b);
  } catch (cause) {
    return { ok: false, side, problem: importFailure(cause, input[side].importerId) };
  }
}
