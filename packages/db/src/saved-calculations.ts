import { and, asc, desc, eq, gt, lt, sql } from 'drizzle-orm';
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
  filters: Partial<Pick<typeof reports.$inferSelect, 'jurisdiction' | 'taxYear'>> & {
    order?: 'newest' | 'oldest';
  } = {},
) {
  const owner = and(eq(reports.tenantId, tenantId), eq(reports.userId, userId));
  const direction = filters.order === 'newest' ? desc : asc;
  function after(id: string) {
    if (!filters.order) return gt(reports.id, id);
    // Keep PostgreSQL microseconds. Converting the cursor timestamp to Date
    // could skip or repeat rows. An unknown or foreign cursor matches nothing.
    const anchor = tx
      .select({ savedAt: reports.savedAt })
      .from(reports)
      .where(and(owner, eq(reports.id, id)));
    const compare = filters.order === 'newest' ? lt : gt;
    return compare(sql`(${reports.savedAt}, ${reports.id})`, sql`(${anchor}, ${id})`);
  }
  return tx
    .select(metadata)
    .from(reports)
    .where(
      and(
        owner,
        filters.jurisdiction !== undefined
          ? eq(reports.jurisdiction, filters.jurisdiction)
          : undefined,
        filters.taxYear !== undefined ? eq(reports.taxYear, filters.taxYear) : undefined,
        cursor ? after(cursor) : undefined,
      ),
    )
    .orderBy(
      ...(filters.order ? [direction(reports.savedAt), direction(reports.id)] : [asc(reports.id)]),
    )
    .limit(51);
}
