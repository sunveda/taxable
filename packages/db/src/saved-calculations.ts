import { and, asc, eq, gt } from 'drizzle-orm';
import type { Tx } from './client';
import { lockSnapshotOwner } from './repo';
import { savedCalculations as reports } from './schema';

export async function saveCalculation(tx: Tx, report: typeof reports.$inferInsert) {
  if (!(await lockSnapshotOwner(tx, report.tenantId, report.userId))) return false;
  await tx.insert(reports).values(report).onConflictDoNothing();
  return true;
}

export async function getSavedCalculation(tx: Tx, tenantId: string, userId: string, id: string) {
  const [row] = await tx
    .select({
      reportJson: reports.reportJson,
      jurisdiction: reports.jurisdiction,
      taxYear: reports.taxYear,
    })
    .from(reports)
    .where(and(eq(reports.tenantId, tenantId), eq(reports.userId, userId), eq(reports.id, id)));
  return row;
}

/** Source references are only needed for a provenance lookup. Keep report downloads and comparisons small. */
export async function getSavedCalculationEvidence(
  tx: Tx,
  tenantId: string,
  userId: string,
  id: string,
) {
  const [row] = await tx
    .select({ reportJson: reports.reportJson, sourceRefs: reports.sourceRefs })
    .from(reports)
    .where(and(eq(reports.tenantId, tenantId), eq(reports.userId, userId), eq(reports.id, id)));
  return row;
}

const metadata = {
  id: reports.id,
  jurisdiction: reports.jurisdiction,
  taxYear: reports.taxYear,
  savedAt: reports.savedAt,
  timeZone: reports.recordedZone,
};

export async function getSavedCalculationMeta(
  tx: Tx,
  tenantId: string,
  userId: string,
  id: string,
) {
  const [row] = await tx
    .select(metadata)
    .from(reports)
    .where(and(eq(reports.tenantId, tenantId), eq(reports.userId, userId), eq(reports.id, id)));
  return row;
}

export function listSavedCalculations(
  tx: Tx,
  tenantId: string,
  userId: string,
  cursor?: string,
  filters: Partial<Pick<typeof reports.$inferSelect, 'jurisdiction' | 'taxYear'>> = {},
) {
  return tx
    .select(metadata)
    .from(reports)
    .where(
      and(
        eq(reports.tenantId, tenantId),
        eq(reports.userId, userId),
        filters.jurisdiction !== undefined
          ? eq(reports.jurisdiction, filters.jurisdiction)
          : undefined,
        filters.taxYear !== undefined ? eq(reports.taxYear, filters.taxYear) : undefined,
        cursor ? gt(reports.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(reports.id))
    .limit(51);
}
