import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from '@hono/zod-openapi';
import { parseBrokerStatement } from '@svdt/importers';
import { BrokerStatementMeta } from './schemas';

// Keep the stored fields intact for exact comparison with the importer's output.
const snapshotSchema = BrokerStatementMeta.extend({ lines: z.array(z.unknown()) });

export function checkBrokerStatement(
  document: unknown,
  original: Uint8Array,
  expectedId: string,
  expectedSha256: string,
) {
  const statements: unknown[] = Array.isArray(document) ? document : [document];
  const matches = statements.filter(
    (item) => item && typeof item === 'object' && 'id' in item && item.id === expectedId,
  );
  if (matches.length !== 1)
    throw new Error('Expected exactly one snapshot with the selected statement ID.');
  const result = snapshotSchema.safeParse(matches[0]);
  if (!result.success) throw new Error('Invalid broker statement snapshot.');
  const statement = result.data;
  const sha256 = hash('sha256', original);
  if (sha256 !== expectedSha256 || sha256 !== statement.sha256)
    throw new Error('Original CSV SHA-256 differs from the snapshot or the expected checksum.');

  const lines = parseBrokerStatement(
    new TextDecoder('utf-8', { fatal: true }).decode(original),
    statement.taxYear,
  );
  if (statement.lineCount !== lines.length || !isDeepStrictEqual(statement.lines, lines))
    throw new Error('Normalized broker statement rows differ from the original CSV.');
  return { statementId: statement.id, sha256, rowCount: lines.length };
}
