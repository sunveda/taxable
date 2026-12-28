import {
  BrokerStatementError,
  CsvInputError,
  inspectBrokerStatement,
  type StatementIssueCode,
} from '@svdt/importers';
import { validStatementYear } from './broker-statements';
import { maxStatementBytes } from './upload-limits';

export type StatementCheck =
  | {
      ok: true;
      sales: number;
      aggregates: number;
      missingBasis: number;
      zeroBasis: number;
      unknownCoverage: number;
    }
  | { ok: false; reason: 'file' | 'year' | 'failed' | 'encoding' }
  | {
      ok: false;
      reason: 'structure';
      line: number;
      code: StatementIssueCode | CsvInputError['code'];
    }
  | {
      ok: false;
      reason: 'issues';
      count: number;
      examples: { code: StatementIssueCode; line: number }[];
      file: Blob;
    };

// All record contents, decimals and parser messages stay inside the local worker.
export async function previewBrokerStatement(
  file: File | null,
  year: number,
): Promise<StatementCheck> {
  if (!validStatementYear(year)) return { ok: false, reason: 'year' };
  if (!file || !file.size || file.size > maxStatementBytes) return { ok: false, reason: 'file' };
  try {
    const bytes = await file.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return { ok: false, reason: 'encoding' };
    }
    const result = inspectBrokerStatement(text, year);
    if (!result.ok) {
      const csv = result.issues.map(({ code, line }) => [code, line].join(',')).join('\r\n');
      return {
        ok: false,
        reason: 'issues',
        count: result.issues.length,
        examples: result.issues.slice(0, 5),
        file: new Blob(['issue,source_line\r\n', csv, '\r\n'], { type: 'text/csv;charset=utf-8' }),
      };
    }
    const counts = {
      ok: true as const,
      sales: 0,
      aggregates: 0,
      missingBasis: 0,
      zeroBasis: 0,
      unknownCoverage: 0,
    };
    for (const line of result.lines) {
      if (line.kind === 'sale') counts.sales++;
      else counts.aggregates++;
      if (line.costBasis === null) counts.missingBasis++;
      else if (!/[1-9]/.test(line.costBasis)) counts.zeroBasis++;
      if (line.coverage === 'unknown') counts.unknownCoverage++;
    }
    return counts;
  } catch (error) {
    if (error instanceof CsvInputError || error instanceof BrokerStatementError)
      return { ok: false, reason: 'structure', line: error.line, code: error.code };
    return { ok: false, reason: 'failed' };
  }
}
