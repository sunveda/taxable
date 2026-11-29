import { createHash } from 'node:crypto';
import type { BrokerStatementLine } from '@svdt/domain';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { Tx } from './client';
import { brokerStatements as s, users } from './schema';

const metadata = {
  id: s.id,
  accountName: s.accountName,
  taxYear: s.taxYear,
  sha256: s.sha256,
  lineCount: s.lineCount,
  createdAt: s.createdAt,
};
const owner = (tenantId: string, userId: string) =>
  and(eq(s.tenantId, tenantId), eq(s.userId, userId));

export async function saveBrokerStatement(
  tx: Tx,
  input: {
    tenantId: string;
    userId: string;
    accountName: string;
    taxYear: number;
    content: Uint8Array;
    lines: BrokerStatementLine[];
  },
) {
  // A concurrent purge must either finish first or wait for this snapshot.
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, input.tenantId), eq(users.id, input.userId)))
    .for('key share');
  if (!user) return null;
  const sha256 = createHash('sha256').update(input.content).digest('hex');
  const [created] = await tx
    .insert(s)
    .values({ ...input, sha256, lineCount: input.lines.length })
    .onConflictDoNothing({ target: [s.tenantId, s.userId, s.accountName, s.taxYear, s.sha256] })
    .returning(metadata);
  if (created) return { statement: created, created: true };
  const [existing] = await tx
    .select(metadata)
    .from(s)
    .where(
      and(
        owner(input.tenantId, input.userId),
        eq(s.accountName, input.accountName),
        eq(s.taxYear, input.taxYear),
        eq(s.sha256, sha256),
      ),
    );
  if (!existing) throw new Error('Statement unavailable after import conflict');
  return { statement: existing, created: false };
}

export async function getBrokerStatement(tx: Tx, tenantId: string, userId: string, id: string) {
  const [statement] = await tx
    .select({ ...metadata, lines: s.lines })
    .from(s)
    .where(and(owner(tenantId, userId), eq(s.id, id)));
  return statement;
}

export function listBrokerStatements(
  tx: Tx,
  tenantId: string,
  userId: string,
  account: string,
  year: number,
  after?: string,
) {
  return tx
    .select(metadata)
    .from(s)
    .where(
      and(
        owner(tenantId, userId),
        eq(s.accountName, account),
        eq(s.taxYear, year),
        after ? gt(s.id, after) : undefined,
      ),
    )
    .orderBy(asc(s.id))
    .limit(51);
}

/** Load normalized evidence only, including snapshots beyond the first UI page. */
export function brokerStatementsForWorksheet(
  tx: Tx,
  tenantId: string,
  userId: string,
  account: string,
  year: number,
) {
  return tx
    .select({ id: s.id, sha256: s.sha256, lines: s.lines })
    .from(s)
    .where(and(owner(tenantId, userId), eq(s.accountName, account), eq(s.taxYear, year)))
    .orderBy(asc(s.id));
}
