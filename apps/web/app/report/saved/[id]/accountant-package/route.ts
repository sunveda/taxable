import { selectedBrokerSources } from '@svdt/domain';
import {
  statementMismatch,
  verifyStatementSource,
} from '../../../../../lib/verify-statement-source';
import { accountantPackage } from '../../../../../lib/accountant-package';
import { ApiError, snapshotIdPattern, type Calculation } from '../../../../../lib/api-types';
import { canBundleOriginals, type Statement } from '../../../../../lib/broker-statements';
import { getBackend } from '../../../../../lib/backend';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  const headers = { 'Cache-Control': 'private, no-store' };
  const messages = t(session.lang).report;
  const originalsFlag = new URL(request.url).searchParams.getAll('originals');
  const includeOriginals = originalsFlag.length === 1 && originalsFlag[0] === '1';
  if (!snapshotIdPattern.test(id) || (originalsFlag.length > 0 && !includeOriginals))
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
    const selections = selectedBrokerSources(calculation);
    if (!selections || (includeOriginals && !canBundleOriginals(selections)))
      throw statementMismatch();
    const originals = includeOriginals ? new Map<string, Uint8Array>() : undefined;
    // A calculation may use the same immutable upload in both worksheets.
    async function source(statementId: string) {
      const selection = selections?.get(statementId);
      if (!selection || selection.conflict) throw statementMismatch();
      const { accountName, sha256: checksum } = selection;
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
        throw statementMismatch();
      }
      if (!cached && checksum !== undefined) {
        const bytes = await verifyStatementSource(backend, session.userId, statement);
        originals?.set(statementId, bytes);
      }
      sources.set(statementId, statement);
      return statement;
    }
    const selected = reconciliation ? await source(reconciliation.statementId) : undefined;
    const worksheetStatements: Statement[] = [];
    if (unreportedSalesWorksheet) {
      const { statementIds } = unreportedSalesWorksheet;
      for (let start = 0; start < statementIds.length; start += 8) {
        const batch = statementIds.slice(start, start + 8);
        worksheetStatements.push(...(await Promise.all(batch.map(source))));
      }
    }
    const zip = await accountantPackage(
      json,
      false,
      selected,
      unreportedSalesWorksheet ? worksheetStatements : undefined,
      originals,
    );
    return new Response(zip, {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="svdt-${id}-accountant${includeOriginals ? '-with-originals' : ''}.zip"`,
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
