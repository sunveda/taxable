import { parseCsvRecords, tableFromHeader } from './csv';
import { krakenLedgersCsv } from './formats/kraken';
import { pageData } from './page-json';

type Position = { page: number; row: number };
export type KrakenProblem = {
  error: 'files' | 'page' | 'record' | 'duplicate' | 'paging' | 'empty' | 'failed';
  page?: number;
  row?: number;
  first?: Position;
};
export type KrakenReview = {
  csv: string;
  importerId: string;
  pages: { rows: number; firstLine: number; lastLine: number }[];
  events: number;
  skipped: number;
  rows: number;
  warnings: (Position & { line: number })[];
};

const limit = 4 * 1024 * 1024;
const columns = ['refid', 'time', 'type', 'subtype', 'aclass', 'asset', 'amount', 'fee', 'balance'];
function fields(data: unknown, allowed: string[]): data is Record<string, unknown> {
  return (
    !!data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Object.keys(data).every((key) => allowed.includes(key))
  );
}
function utf8Size(text: string) {
  let size = 0;
  for (const character of text) {
    const cp = character.codePointAt(0)!;
    size += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
  }
  return size;
}
function safeNumber(raw: string) {
  // A rounded epoch can move a transaction into a different tax year.
  return (
    /^\d{1,10}(?:\.\d{1,6})?$/.test(raw) &&
    String(Number(raw)) === (raw.includes('.') ? raw.replace(/0+$/, '').replace(/\.$/, '') : raw)
  );
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
function decimal(value: unknown): value is string {
  return typeof value === 'string' && /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/.test(value);
}
function formatRow(id: string, value: unknown) {
  if (!identifier(id) || !fields(value, columns)) return null;
  const { refid, time, type, subtype, aclass, asset, amount, fee, balance } = value;
  if (
    !identifier(refid) ||
    typeof time !== 'number' ||
    time < 1230768000 ||
    !identifier(type) ||
    !(subtype === '' || identifier(subtype)) ||
    aclass !== 'currency' ||
    typeof asset !== 'string' ||
    !/^[A-Z0-9]{1,24}(?:\.[A-Z0-9]{1,12})?$/.test(asset) ||
    !decimal(amount) ||
    !decimal(fee) ||
    fee.startsWith('-') ||
    !decimal(balance)
  )
    return null;
  const [seconds, fraction] = String(time).split('.');
  const utc =
    new Date(Number(seconds) * 1000).toISOString().slice(0, 19) +
    (fraction ? '.' + fraction : '') +
    'Z';
  // Strict alphabets above exclude CSV delimiters, line breaks and formulas.
  // Do not export balances or opaque pagination tokens.
  return { time, line: [id, refid, utc, type, subtype, aclass, asset, amount, fee].join(',') };
}

// https://docs.kraken.com/api-reference/account-data/get-ledgers-info
// Saved replies cannot prove that the requests used the same account and
// filters. Reject detectable gaps. Never treat count on a full page as a total.
export function krakenLedgerPages(texts: readonly string[]): KrakenReview | KrakenProblem {
  if (!texts.length || texts.length > 100) return { error: 'files' };
  let bytes = 0;
  const lines = ['txid,refid,time,type,subtype,aclass,asset,amount,fee'];
  const positions: Position[] = [];
  const ids = new Map<string, Position>();
  const tokens = new Set<string>();
  const pages: KrakenReview['pages'] = [];
  let priorOldest = Infinity;
  let mode: 'offset' | 'cursor' | undefined;
  for (const [index, text] of texts.entries()) {
    const page = index + 1;
    if (typeof text !== 'string' || text.length > limit || (bytes += utf8Size(text)) > limit)
      return { error: 'files' };
    let data: unknown;
    try {
      data = pageData(text, safeNumber);
    } catch {
      return { error: 'page', page };
    }
    if (
      !fields(data, ['error', 'result']) ||
      !Array.isArray(data.error) ||
      data.error.length ||
      !fields(data.result, ['ledger', 'count', 'cursor'])
    )
      return { error: 'page', page };
    const { ledger, count, cursor } = data.result;
    if (
      !ledger ||
      typeof ledger !== 'object' ||
      Array.isArray(ledger) ||
      !(
        count === null ||
        (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0)
      ) ||
      !(cursor == null || fields(cursor, ['next']))
    )
      return { error: 'page', page };
    const entries = Object.entries(ledger);
    const next = cursor?.next;
    const last = page === texts.length;
    if (entries.length > 50 || (!last && !entries.length)) return { error: 'paging', page };
    if (count === null) {
      // A lone null count without cursor.next could also be without_count.
      if (
        mode === 'offset' ||
        (last && (next != null || (!mode && entries.length === 50))) ||
        (!last && (typeof next !== 'string' || !next.trim() || tokens.has(next)))
      )
        return { error: 'paging', page };
      if (typeof next === 'string') tokens.add(next);
      mode = 'cursor';
    } else {
      if (
        mode === 'cursor' ||
        next != null ||
        (last
          ? entries.length === 50 || count !== positions.length + entries.length
          : entries.length !== 50 || count < positions.length + entries.length)
      )
        return { error: 'paging', page };
      mode = 'offset';
    }
    const firstLine = lines.length + 1;
    let oldest = Infinity;
    for (const [offset, [id, record]] of entries.entries()) {
      const row = offset + 1;
      const first = ids.get(id);
      if (first) return { error: 'duplicate', page, row, first };
      const parsed = formatRow(id, record);
      if (!parsed) return { error: 'record', page, row };
      if (parsed.time > priorOldest) return { error: 'paging', page, row };
      oldest = Math.min(oldest, parsed.time);
      ids.set(id, { page, row });
      positions.push({ page, row });
      lines.push(parsed.line);
    }
    priorOldest = oldest;
    pages.push({ rows: entries.length, firstLine, lastLine: lines.length });
  }
  if (!positions.length) return { error: 'empty' };
  const csv = lines.join('\r\n') + '\r\n';
  if (csv.length > limit) return { error: 'files' };
  const parsed = krakenLedgersCsv.parse(tableFromHeader(parseCsvRecords(csv), 0), {
    accountId: 'preview',
  });
  const warnings: KrakenReview['warnings'] = [];
  for (const warning of parsed.warnings) {
    const line = warning.line;
    if (!line || !positions[line - 2]) return { error: 'failed' };
    warnings.push({ ...positions[line - 2]!, line });
  }
  return {
    csv,
    importerId: krakenLedgersCsv.id,
    pages,
    rows: positions.length,
    events: parsed.events.length,
    skipped: parsed.stats.skipped,
    warnings,
  };
}
