import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from '@hono/zod-openapi';
import { currentStatementChecksums } from '@svdt/domain';
import { checkBrokerStatementRows } from '@svdt/importers';
import { verifyReport } from './report-provenance';
import { BrokerStatementMeta, CalculationSchema, UnreportedWorksheet } from './schemas';

// Keep the stored fields intact for exact comparison with the importer's output.
const snapshotSchema = BrokerStatementMeta.extend({ lines: z.array(z.unknown()) });

function selectStatement(document: unknown, expectedId: string) {
  const statements: unknown[] = Array.isArray(document) ? document : [document];
  const matches = statements.filter(
    (item) => item && typeof item === 'object' && 'id' in item && item.id === expectedId,
  );
  if (matches.length !== 1)
    throw new Error('Expected exactly one snapshot with the selected statement ID.');
  const result = snapshotSchema.safeParse(matches[0]);
  if (!result.success) throw new Error('Invalid broker statement snapshot.');
  return result.data;
}

export function checkBrokerStatement(
  document: unknown,
  original: Uint8Array,
  expectedId: string,
  expectedSha256: string,
) {
  return checkStatementSource(selectStatement(document, expectedId), original, expectedSha256);
}

function checkStatementSource(
  statement: z.infer<typeof snapshotSchema>,
  original: Uint8Array,
  expectedSha256: string,
) {
  const sha256 = hash('sha256', original);
  if (sha256 !== expectedSha256 || sha256 !== statement.sha256)
    throw new Error('Original CSV SHA-256 differs from the snapshot or the expected checksum.');

  const rowCount = checkBrokerStatementRows(
    statement,
    new TextDecoder('utf-8', { fatal: true }).decode(original),
    isDeepStrictEqual,
  );
  return { statementId: statement.id, sha256, rowCount };
}

const reportSources = z.object({
  taxYear: CalculationSchema.shape.taxYear,
  reconciliation: CalculationSchema.shape.reconciliation
    .unwrap()
    .pick({
      accountName: true,
      statementId: true,
      statementSha256: true,
    })
    .optional(),
  unreportedSalesWorksheet: UnreportedWorksheet.pick({
    accountName: true,
    statementIds: true,
    statementEvidence: true,
  })
    .partial({ statementEvidence: true })
    .optional(),
});

export function checkReportBrokerStatement(
  report: unknown,
  document: unknown,
  original: Uint8Array,
  expectedReportId: string,
  statementId: string,
) {
  const { payload, provenance } = verifyReport(report, expectedReportId);
  const {
    taxYear,
    reconciliation,
    unreportedSalesWorksheet: worksheet,
  } = reportSources.parse(payload);
  const checksums = currentStatementChecksums(worksheet);
  if (!checksums) throw new Error('The saved correction schedule is inconsistent.');
  const statement = selectStatement(document, statementId);
  const comparison = reconciliation?.statementId === statementId ? reconciliation : undefined;
  const accountWorksheet = worksheet?.statementIds.includes(statementId) ? worksheet : undefined;
  if (!comparison && !accountWorksheet)
    throw new Error('The report did not select this statement.');
  if (
    statement.taxYear !== taxYear ||
    (comparison && comparison.accountName !== statement.accountName) ||
    (accountWorksheet && accountWorksheet.accountName !== statement.accountName)
  ) {
    throw new Error('Statement account or year differs from the report.');
  }
  const worksheetSha256 = checksums.get(statementId);
  if (
    comparison?.statementSha256 &&
    worksheetSha256 &&
    comparison.statementSha256 !== worksheetSha256
  )
    throw new Error('The saved worksheets disagree on the statement checksum.');
  const checksum = comparison?.statementSha256 ?? worksheetSha256;
  if (!checksum)
    throw new Error(
      'This report did not record a checksum for the selected statement. Use check-broker-statement with a separately retained upload checksum.',
    );
  return { reportId: provenance.reportId, ...checkStatementSource(statement, original, checksum) };
}
