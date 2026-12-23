import { hash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client';
import { withTenant } from './client';
import { getUser } from './repo';
import { brokerStatements, imports, rawBlobs } from './schema';

const format = 'svdt-uploads-v1' as const;

// Hash file bytes inside Postgres. Only metadata crosses the database connection.
export async function verifyUploads(database: Database, tenantId: string, userId: string) {
  return withTenant(
    database,
    tenantId,
    async (tx) => {
      const user = await getUser(tx, tenantId, userId);
      if (!user) return null;
      const owner = and(eq(imports.tenantId, tenantId), eq(imports.userId, user.id));
      const receipts = await tx
        .select({
          id: imports.id,
          account: imports.accountName,
          importer: imports.importerId,
          filename: imports.filename,
          encoding: imports.encoding,
          sha256: imports.sha256,
        })
        .from(imports)
        .where(owner)
        .orderBy(asc(imports.id));

      // One check per distinct file, even when many imports reuse the same bytes.
      const files = await tx
        .select({
          sha256: rawBlobs.sha256,
          valid: sql<boolean>`octet_length(${rawBlobs.content}) = ${rawBlobs.sizeBytes}
          and encode(sha256(${rawBlobs.content}), 'hex') = ${rawBlobs.sha256}`,
        })
        .from(rawBlobs)
        .where(
          and(
            eq(rawBlobs.tenantId, tenantId),
            inArray(
              rawBlobs.sha256,
              tx.select({ sha256: imports.sha256 }).from(imports).where(owner),
            ),
          ),
        );
      const verified = new Set(files.filter((file) => file.valid).map((file) => file.sha256));
      if (receipts.some((row) => !verified.has(row.sha256))) return 'invalid' as const;

      const statements = await tx
        .select({
          id: brokerStatements.id,
          account: brokerStatements.accountName,
          year: brokerStatements.taxYear,
          sha256: brokerStatements.sha256,
          valid: sql<boolean>`encode(sha256(${brokerStatements.content}), 'hex') = ${brokerStatements.sha256}`,
        })
        .from(brokerStatements)
        .where(and(eq(brokerStatements.tenantId, tenantId), eq(brokerStatements.userId, user.id)))
        .orderBy(asc(brokerStatements.id));
      if (statements.some((row) => !row.valid)) return 'invalid' as const;

      // Fixed tuple order and UUID sorting make independent snapshots comparable.
      const summarize = (kind: string, rows: unknown[][]) => ({
        count: rows.length,
        sha256: hash('sha256', JSON.stringify([format, user.id, kind, rows])),
      });
      return {
        format,
        imports: summarize(
          'imports',
          receipts.map((r) => [r.id, r.account, r.importer, r.filename, r.encoding, r.sha256]),
        ),
        brokerStatements: summarize(
          'brokerStatements',
          statements.map((r) => [r.id, r.account, r.year, r.sha256]),
        ),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
