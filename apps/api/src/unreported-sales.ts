import { createHash } from 'node:crypto';
import { type BrokerStatementLine } from '@svdt/domain';
import { assessUnreportedSales, type CalculationResult } from '@svdt/tax-engine';
import type { z } from '@hono/zod-openapi';
import type { UnreportedRequest, UnreportedWorksheet } from './schemas';

export class WorksheetInputError extends Error {}

interface Snapshot {
  id: string;
  sha256: string;
  lines: BrokerStatementLine[];
}

export function unreportedSalesWorksheet(
  result: CalculationResult,
  owner: { tenantId: string; userId: string },
  request: z.infer<typeof UnreportedRequest>,
  snapshots: Snapshot[],
): z.infer<typeof UnreportedWorksheet> {
  const ids = new Set(snapshots.map((snapshot) => snapshot.id));
  const replaced = new Map(request.replacements?.map((r) => [r.previousId, r.currentId]));
  if (
    replaced.size !== (request.replacements?.length ?? 0) ||
    request.replacements?.some(
      (r) => !ids.has(r.previousId) || !ids.has(r.currentId) || replaced.has(r.currentId),
    )
  )
    throw new WorksheetInputError(
      'Each previous snapshot must refer to one current snapshot from this account and year.',
    );

  const active = snapshots.filter((s) => !replaced.has(s.id));
  const statementIds = active.map((s) => s.id).sort();
  const context = createHash('sha256').update(
    JSON.stringify([
      'unreported-sale-v1',
      owner.tenantId,
      owner.userId,
      result.taxYear,
      request.accountName,
      result.engineVersion,
      result.rulePack.version,
      result.timeZone,
      statementIds,
    ]),
  );
  const remaining = new Map(request.confirmed?.map((c) => [c.reviewKey, c]));
  if (remaining.size !== (request.confirmed?.length ?? 0))
    throw new WorksheetInputError('Submit each review key once.');
  const entries: z.infer<typeof UnreportedWorksheet>['entries'] = [];
  for (const candidate of assessUnreportedSales(
    result,
    request.accountName,
    active.map((s) => s.lines),
  )) {
    if (candidate.status !== 'eligible') {
      entries.push(candidate);
      continue;
    }
    const { disposal, columns } = candidate;
    const disposalId = disposal.id;
    const reviewKey = context.copy().update(JSON.stringify(disposal)).digest('hex');
    const confirmation = remaining.get(reviewKey);
    if (!confirmation) {
      entries.push({ disposalId, status: 'awaiting_confirmation', reviewKey });
      continue;
    }
    remaining.delete(reviewKey);
    entries.push({
      disposalId,
      status: 'draft',
      columns: {
        ...columns,
        description: [columns.description, confirmation.saleTransactionId]
          .filter(Boolean)
          .join(' '),
      },
    });
  }
  if (remaining.size)
    throw new WorksheetInputError(
      'One or more confirmations are no longer eligible. Refresh the worksheet and review the sales again.',
    );
  const statementEvidence = snapshots.map(({ id, sha256 }) => ({
    id,
    sha256,
    replacedBy: replaced.get(id) ?? null,
  }));
  return { accountName: request.accountName, statementIds, statementEvidence, entries };
}
