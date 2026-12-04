import { hash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { checkBrokerStatementRows } from '@svdt/importers';
import { accountantPackage } from '../../../../../lib/accountant-package';
import { ApiError, snapshotIdPattern, type Calculation } from '../../../../../lib/api-types';
import type { Statement, UnreportedWorksheet } from '../../../../../lib/broker-statements';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';

const sourceMismatch = () =>
  new ApiError(409, 'statement_mismatch', 'The archived statement could not be confirmed.');

function currentStatementChecksums(worksheet: UnreportedWorksheet | undefined) {
  const checksums = new Map<string, string>();
  if (worksheet?.statementEvidence === undefined) return checksums;
  const current = new Set(worksheet.statementIds);
  const seen = new Set<string>();
  for (const { id, sha256, replacedBy } of worksheet.statementEvidence) {
    if (seen.has(id) || !snapshotIdPattern.test(sha256)) throw sourceMismatch();
    seen.add(id);
    if (replacedBy === null) {
      if (!current.has(id)) throw sourceMismatch();
      checksums.set(id, sha256);
    } else if (current.has(id) || !current.has(replacedBy)) {
      throw sourceMismatch();
    }
  }
  if (checksums.size !== worksheet.statementIds.length) throw sourceMismatch();
  return checksums;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const headers = { 'Cache-Control': 'private, no-store' };
  const messages = t(session.lang).report;
  if (!snapshotIdPattern.test(id))
    return new Response(messages.savedPackageError, { status: 400, headers });

  try {
    const backend = getBackend();
    const report = await backend.downloadSavedCalculation(session.userId, id, true);
    const json = await report.text();
    const calculation: Calculation | null = JSON.parse(json);
    if (calculation?.provenance?.reportId !== id)
      throw new ApiError(
        502,
        'verification_unconfirmed',
        'The API returned a different report identity.',
      );
    const { reconciliation, unreportedSalesWorksheet, taxYear } = calculation;
    const sources = new Map<string, Statement>();
    const worksheetChecksums = currentStatementChecksums(unreportedSalesWorksheet);
    // A calculation may use the same immutable upload in both worksheets.
    async function source(statementId: string, accountName: string, checksum: string | undefined) {
      const cached = sources.get(statementId);
      const statement = cached ?? (await backend.getStatement(session.userId, statementId));
      if (
        !statement ||
        statement.id !== statementId ||
        statement.accountName !== accountName ||
        statement.taxYear !== taxYear ||
        (checksum !== undefined && statement.sha256 !== checksum) ||
        !Array.isArray(statement.lines) ||
        statement.lines.length !== statement.lineCount
      ) {
        throw sourceMismatch();
      }
      if (!cached && checksum !== undefined) {
        const original = await backend.getStatementSource(session.userId, statementId);
        const bytes = new Uint8Array(await original.arrayBuffer());
        if (hash('sha256', bytes) !== checksum) throw sourceMismatch();
        try {
          checkBrokerStatementRows(
            statement,
            new TextDecoder('utf-8', { fatal: true }).decode(bytes),
            isDeepStrictEqual,
          );
        } catch {
          throw sourceMismatch();
        }
      }
      sources.set(statementId, statement);
      return statement;
    }
    const selected = reconciliation
      ? await source(
          reconciliation.statementId,
          reconciliation.accountName,
          reconciliation.statementSha256 ?? worksheetChecksums.get(reconciliation.statementId),
        )
      : undefined;
    const worksheetStatements: Statement[] = [];
    if (unreportedSalesWorksheet) {
      const { accountName, statementIds } = unreportedSalesWorksheet;
      for (let start = 0; start < statementIds.length; start += 8) {
        const batch = statementIds.slice(start, start + 8);
        worksheetStatements.push(
          ...(await Promise.all(
            batch.map((id) => source(id, accountName, worksheetChecksums.get(id))),
          )),
        );
      }
    }
    const zip = await accountantPackage(
      json,
      false,
      selected,
      unreportedSalesWorksheet ? worksheetStatements : undefined,
    );
    return new Response(zip, {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="svdt-${id}-accountant.zip"`,
      },
    });
  } catch (error) {
    let message = messages.savedPackageError;
    if (error instanceof ApiError) {
      if (error.code === 'invalid_saved_calculation' || error.code === 'verification_unconfirmed')
        message = messages.savedPackageVerificationError;
      if (error.code === 'statement_mismatch') message = messages.savedPackageSourceError;
    }
    return new Response(message, {
      status: error instanceof ApiError ? error.status : 502,
      headers,
    });
  }
}
