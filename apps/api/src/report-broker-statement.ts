import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from '@hono/zod-openapi';
import { selectedBrokerSources } from '@svdt/domain';
import { checkBrokerStatementRows } from '@svdt/importers';
import { brokerSourceSchedule, brokerStatementHistory } from '@svdt/importers/accountant-csv';
import { verifyReport } from './report-provenance';
import {
  BrokerStatementMeta,
  BrokerStatementSchema,
  CalculationSchema,
  UnreportedWorksheet,
} from './schemas';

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

function verifiedBrokerSources(report: unknown, expectedReportId: string) {
  const { payload, provenance } = verifyReport(report, expectedReportId);
  const sources = reportSources.parse(payload);
  const selected = selectedBrokerSources(sources);
  if (!selected) throw new Error('The saved correction schedule is inconsistent.');
  return { reportId: provenance.reportId, sources, selected };
}

export function checkReportBrokerHistory(
  report: unknown,
  history: Uint8Array,
  expectedReportId: string,
) {
  const { reportId, sources } = verifiedBrokerSources(report, expectedReportId);
  const evidence = sources.unreportedSalesWorksheet?.statementEvidence;
  if (!evidence) throw new Error('This report did not record a broker statement history.');
  if (!Buffer.from(brokerStatementHistory(evidence)).equals(history))
    throw new Error('The broker statement history CSV differs from the saved worksheet.');
  return { reportId, statementsCompared: evidence.length };
}

type VerifiedSources = ReturnType<typeof verifiedBrokerSources>;

function recordedChecksum(
  { selected, sources }: VerifiedSources,
  statement: z.infer<typeof snapshotSchema>,
) {
  const source = selected.get(statement.id);
  if (!source) throw new Error('The report did not select this statement.');
  if (
    source.conflict === 'account' ||
    statement.taxYear !== sources.taxYear ||
    statement.accountName !== source.accountName
  )
    throw new Error('Statement account or year differs from the report.');
  if (source.conflict === 'checksum')
    throw new Error('The saved worksheets disagree on the statement checksum.');
  const checksum = source.sha256;
  if (!checksum)
    throw new Error(
      'This report did not record a checksum for the selected statement. Use check-broker-statement with a separately retained upload checksum.',
    );
  return checksum;
}

function checkSavedSchedule(
  { sources, selected }: VerifiedSources,
  document: unknown,
  schedule: Uint8Array,
) {
  // The two archived JSON formats identify different CSV schedules, even with a single statement.
  const snapshots = Array.isArray(document)
    ? z.array(BrokerStatementSchema).parse(document)
    : BrokerStatementSchema.parse(document);
  const snapshotList = Array.isArray(snapshots) ? snapshots : [snapshots];
  const expectedIds = Array.isArray(snapshots)
    ? sources.unreportedSalesWorksheet?.statementIds
    : [sources.reconciliation?.statementId];
  const snapshotIds = snapshotList.map((snapshot) => snapshot.id);
  if (
    !expectedIds ||
    new Set(snapshotIds).size !== snapshotIds.length ||
    !isDeepStrictEqual(snapshotIds, expectedIds)
  )
    throw new Error('Schedule snapshots differ from the statements selected for this worksheet.');
  for (const snapshot of snapshotList) {
    const selection = selected.get(snapshot.id);
    if (
      !selection ||
      selection.conflict ||
      selection.accountName !== snapshot.accountName ||
      snapshot.taxYear !== sources.taxYear ||
      snapshot.lines.length !== snapshot.lineCount ||
      (selection.sha256 !== undefined && selection.sha256 !== snapshot.sha256)
    )
      throw new Error('Schedule snapshot metadata differs from the saved report.');
  }
  if (!Buffer.from(brokerSourceSchedule(snapshots)).equals(schedule))
    throw new Error('The exported broker source schedule differs from its normalized snapshots.');
  return snapshotList.reduce((count, snapshot) => count + snapshot.lineCount, 0);
}

export function checkReportBrokerStatement(
  report: unknown,
  document: unknown,
  original: Uint8Array,
  expectedReportId: string,
  statementId: string,
  schedule?: Uint8Array,
) {
  const context = verifiedBrokerSources(report, expectedReportId);
  const statement = selectStatement(document, statementId);
  const checksum = recordedChecksum(context, statement);
  const result = {
    reportId: context.reportId,
    ...checkStatementSource(statement, original, checksum),
  };
  if (schedule === undefined) return result;
  return { ...result, scheduleRowsCompared: checkSavedSchedule(context, document, schedule) };
}

export async function checkReportBrokerWorksheet(
  report: unknown,
  document: unknown,
  schedule: Uint8Array,
  expectedReportId: string,
  readOriginal: (statementId: string) => Promise<Uint8Array>,
) {
  const context = verifiedBrokerSources(report, expectedReportId);
  if (!context.sources.unreportedSalesWorksheet || !Array.isArray(document))
    throw new Error('Expected the account-wide worksheet and its archived statement array.');
  const scheduleRowsCompared = checkSavedSchedule(context, document, schedule);
  const statements = [];
  for (const item of document) {
    // Preserve the original JSON row keys when comparing with the importer.
    const statement = snapshotSchema.parse(item);
    try {
      const checksum = recordedChecksum(context, statement);
      const original = await readOriginal(statement.id);
      statements.push(checkStatementSource(statement, original, checksum));
    } catch (error) {
      throw new Error(
        `Statement ${statement.id}: ${error instanceof Error ? error.message : 'Unable to verify original CSV.'}`,
        { cause: error },
      );
    }
  }
  return { reportId: context.reportId, scheduleRowsCompared, statements };
}
