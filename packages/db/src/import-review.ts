import { and, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Tx } from './client';
import type { SaveImportResult } from './repo';
import { events, imports } from './schema';

const lookupBatchSize = 500;

/** Remaining ledger entries backed by an earlier receipt for the same account. */
export async function listEarlierSourceEvents(
  tx: Tx,
  tenantId: string,
  userId: string,
  accountName: string,
  importerId: string,
  saved: Pick<SaveImportResult, 'importId' | 'sha256'>,
  ids: string[],
  match: 'execution' | 'source_row' = 'source_row',
) {
  // Compare at database precision so a later correction never becomes an earlier entry.
  const sourceMatch =
    match === 'execution'
      ? lt(
          imports.createdAt,
          tx
            .select({ createdAt: imports.createdAt })
            .from(imports)
            .where(
              and(
                eq(imports.tenantId, tenantId),
                eq(imports.userId, userId),
                eq(imports.id, saved.importId),
              ),
            ),
        )
      : eq(imports.sha256, saved.sha256);
  const matches: { id: string; sourceRef: string | null }[] = [];
  for (let start = 0; start < ids.length; start += lookupBatchSize) {
    const rows = await tx
      .select({ id: events.id, sourceRef: sql<string | null>`${events.payload}->>'sourceRef'` })
      .from(events)
      .innerJoin(
        imports,
        and(
          eq(imports.tenantId, events.tenantId),
          eq(imports.userId, events.userId),
          eq(imports.id, events.importId),
        ),
      )
      .where(
        and(
          eq(events.tenantId, tenantId),
          eq(events.userId, userId),
          isNull(events.supersededByImportId),
          eq(events.accountName, accountName),
          eq(events.importerId, importerId),
          sourceMatch,
          ne(events.importId, saved.importId),
          inArray(events.id, ids.slice(start, start + lookupBatchSize)),
        ),
      );
    matches.push(...rows);
  }
  return matches;
}
