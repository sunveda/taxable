import { CsvInputError, decodeText, parseCsvRecords } from '@svdt/importers';
import { maxImportBytes } from './upload-limits';

export type SbiCheck =
  | { issue: 'pair' | 'archive' | 'size' | 'duplicate' | 'failed' }
  | {
      issue: 'encoding' | 'header' | 'quotes' | 'width' | 'empty';
      part: 'trades' | 'cash';
      line?: number;
    }
  | { issue: null; trades: Shape; cash: Shape };

type Shape = { encoding: 'utf-8' | 'shift_jis'; columns: number; rows: number };

// The names identify candidate files only. No verified provider column mapping yet.
const trades = /^TRADE_RECORD_LIST(?:_[^/\\\r\n]+)?\.csv$/i;
const cash = /^CASHFLOW(?:_[^/\\\r\n]+)?\.csv$/i;

function inspect(
  bytes: Uint8Array,
  part: 'trades' | 'cash',
): Shape | Extract<SbiCheck, { part: string }> {
  const { text, encoding } = decodeText(bytes);
  if (text.includes('\0') || text.includes('\uFFFD')) return { issue: 'encoding', part };
  try {
    const [header, ...rows] = parseCsvRecords(text, { strictQuotes: true });
    if (!header) return { issue: 'empty', part };
    const keys = header.fields.map((h) => h.normalize('NFKC').trim().toLowerCase());
    if (
      keys.length < 2 ||
      keys.length > 64 ||
      keys.some((k) => !k || k.length > 120 || /[\p{Cc}\p{Cf}]/u.test(k)) ||
      new Set(keys).size !== keys.length
    )
      return { issue: 'header', part, line: header.line };
    const mismatch = rows.find((r) => r.fields.length !== keys.length);
    if (mismatch) return { issue: 'width', part, line: mismatch.line };
    return { encoding, columns: keys.length, rows: rows.length };
  } catch (error) {
    if (error instanceof CsvInputError) return { issue: 'quotes', part, line: error.line };
    throw error;
  }
}

export async function checkSbiFiles(files: readonly File[]): Promise<SbiCheck> {
  try {
    if (files.some((f) => /\.zip$/i.test(f.name))) return { issue: 'archive' };
    const tradeFile = files.find((f) => trades.test(f.name));
    const cashFile = files.find((f) => cash.test(f.name));
    if (files.length !== 2 || !tradeFile || !cashFile) return { issue: 'pair' };
    if (files.some((f) => !f.size || f.size > maxImportBytes)) return { issue: 'size' };
    const a = new Uint8Array(await tradeFile.arrayBuffer());
    const b = new Uint8Array(await cashFile.arrayBuffer());
    if (a.length === b.length && a.every((value, i) => value === b[i]))
      return { issue: 'duplicate' };
    const tradeShape = inspect(a, 'trades');
    if ('issue' in tradeShape) return tradeShape;
    const cashShape = inspect(b, 'cash');
    if ('issue' in cashShape) return cashShape;
    return { issue: null, trades: tradeShape, cash: cashShape };
  } catch {
    return { issue: 'failed' };
  }
}
