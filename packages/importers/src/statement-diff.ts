import { dec, type BrokerStatementLine } from '@svdt/domain';

const statementFields = [
  'kind',
  'asset',
  'quantity',
  'dateSold',
  'dateAcquired',
  'proceeds',
  'costBasis',
  'coverage',
  'basisReported',
  'saleTransactionId',
] as const satisfies readonly (keyof BrokerStatementLine)[];
export type StatementField = (typeof statementFields)[number];

function fieldValue(row: BrokerStatementLine, field: StatementField) {
  const value = row[field];
  if (value == null) return null;
  if (field === 'quantity' || field === 'proceeds' || field === 'costBasis') {
    return dec(row[field]!).toFixed();
  }
  return value;
}

function signature(row: BrokerStatementLine) {
  return JSON.stringify(statementFields.map((field) => fieldValue(row, field)));
}

function uniqueSales(rows: BrokerStatementLine[]) {
  const indexed = new Map<string, BrokerStatementLine | null>();
  for (const row of rows) {
    const id = row.saleTransactionId;
    if (!id) continue;
    indexed.set(id, indexed.has(id) || row.kind !== 'sale' ? null : row);
  }
  return indexed;
}

export interface StatementDifference {
  before?: BrokerStatementLine;
  after?: BrokerStatementLine;
  fields: readonly StatementField[];
}

export function compareStatementRows(before: BrokerStatementLine[], after: BrokerStatementLine[]) {
  const byContent = new Map<string, BrokerStatementLine[]>();
  for (const row of [...after].reverse()) {
    const key = signature(row);
    const bucket = byContent.get(key);
    if (bucket) bucket.push(row);
    else byContent.set(key, [row]);
  }
  const consumed = new Set<BrokerStatementLine>();
  const remaining = before.filter((row) => {
    const equal = byContent.get(signature(row))?.pop();
    if (equal) consumed.add(equal);
    return !equal;
  });
  const unchanged = before.length - remaining.length;

  // A broker may repeat a transaction ID for different lots. Require uniqueness
  // across both original statements, even if one of those lots matched exactly.
  const leftSales = uniqueSales(before);
  const rightSales = uniqueSales(after);
  const differences: StatementDifference[] = [];
  for (const row of remaining) {
    const id = row.saleTransactionId;
    const match = id && leftSales.get(id) === row ? rightSales.get(id) : null;
    if (match && !consumed.has(match)) {
      consumed.add(match);
      const fields = statementFields.filter(
        (field) => fieldValue(row, field) !== fieldValue(match, field),
      );
      differences.push({ before: row, after: match, fields });
    } else {
      differences.push({ before: row, fields: statementFields });
    }
  }
  for (const row of after) {
    if (!consumed.has(row)) differences.push({ after: row, fields: statementFields });
  }
  return { unchanged, differences };
}

type Source = { id: string; sha256: string; lines: BrokerStatementLine[] };

/** Only paired sales establish changed fields. Preserve both complete normalized
 * rows and the physical line numbers, independently of display filters. */
export function compareBrokerStatements(
  accountName: string,
  taxYear: number,
  baseline: Source,
  comparison: Source,
) {
  const diff = compareStatementRows(baseline.lines, comparison.lines);
  const source = ({ id, sha256, lines }: Source) => ({ id, sha256, lineCount: lines.length });
  const document = {
    format: 'svdt-broker-comparison-v1',
    accountName,
    taxYear,
    baseline: source(baseline),
    comparison: source(comparison),
    unchanged: diff.unchanged,
    differences: diff.differences.map(({ before, after, fields }) =>
      before && after
        ? { kind: 'changed_sale', before, after, changedFields: fields }
        : before
          ? { kind: 'baseline_only', before }
          : { kind: 'comparison_only', after },
    ),
  };
  return { diff, document };
}
