import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkBrokerStatementRows } from '@svdt/importers';
import { ApiError } from './api-types';
import type { Backend } from './backend';
import type { Statement } from './broker-statements';

export function statementMismatch() {
  return new ApiError(409, 'statement_mismatch', 'The archived statement could not be confirmed.');
}

export async function verifyStatementSource(
  backend: Backend,
  userId: string,
  statement: Statement,
) {
  const original = await backend.getStatementSource(userId, statement.id);
  const bytes = new Uint8Array(await original.arrayBuffer());
  if (!original.ok || hash('sha256', bytes) !== statement.sha256) throw statementMismatch();
  try {
    checkBrokerStatementRows(
      statement,
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      isDeepStrictEqual,
    );
  } catch {
    throw statementMismatch();
  }
  return bytes;
}
