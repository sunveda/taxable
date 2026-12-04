import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from './client';
import type { SaveImportResult } from './repo';
import { events, imports } from './schema';

const lookupBatchSize = 500;

/** Remaining ledger entries backed by an earlier receipt for the same file and account. */
export async function listEarlierSourceEvents(
  tx: Tx,
  tenantId: string,
  userId: string,
  accountName: string,
  importerId: string,
  saved: Pick<SaveImportResult, 'importId' | 'sha256'>,
  ids: string[],
) {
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
          eq(imports.sha256, saved.sha256),
          ne(events.importId, saved.importId),
          inArray(events.id, ids.slice(start, start + lookupBatchSize)),
        ),
      );
    matches.push(...rows);
  }
  return matches;
}
