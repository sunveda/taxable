import { issueSourceRows, issueSourceSelection } from '@svdt/tax-engine/report-provenance';
import { z } from 'zod';
import { digest, verifyReport } from './report-provenance';
import { checkSourceCsv } from './report-source-csv';

const identifier = z.string().refine((value) => value.trim().length > 0);
const archivedQueue = z.object({
  issues: z.array(z.object({ id: identifier, eventIds: z.array(identifier) })),
  transferMatches: z
    .array(z.object({ transferId: identifier, withdrawalId: identifier, depositId: identifier }))
    .optional(),
});
const document = z.object({
  reportId: identifier,
  eventId: identifier,
  figure: z.undefined().optional(),
});

export function checkIssueSource(
  evidence: unknown,
  report: unknown,
  csv: Uint8Array,
  expectedId: string,
  rank: number,
  source: number,
  expectedSelection: string,
) {
  const { payload } = verifyReport(report, expectedId);
  const parsed = document.safeParse(evidence);
  if (!parsed.success || parsed.data.reportId !== expectedId)
    throw new Error('Expected transaction evidence from the selected report.');
  const queue = archivedQueue.safeParse(payload);
  const issue = queue.data?.issues[rank - 1];
  if (!Number.isSafeInteger(rank) || !Number.isSafeInteger(source) || !issue || !queue.success)
    throw new Error('Expected a recorded issue at the selected rank.');
  const link = issueSourceRows(issue.eventIds, queue.data.transferMatches ?? [])?.[source - 1];
  if (!link || link.sourceEventId !== parsed.data.eventId)
    throw new Error('The selected issue and source position do not match this transaction.');
  if (digest(issueSourceSelection(rank, source, evidence)) !== expectedSelection)
    throw new Error(
      'The selected issue, source position or evidence differs from the saved queue.',
    );
  return {
    reportId: expectedId,
    rank,
    source,
    sourceRole: link.sourceRole,
    ...checkSourceCsv(evidence, csv),
  };
}
