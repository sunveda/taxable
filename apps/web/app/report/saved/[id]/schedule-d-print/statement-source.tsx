import { selectedBrokerSources, type BrokerStatementLine } from '@svdt/domain';
import { type Calculation, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
import { verifyStatementSource } from '../../../../../lib/verify-statement-source';
import type { Lang } from '../../../../../lib/i18n';
import { brokerCopy } from '../../../../broker-statements/copy';
import { scheduleCopy } from './copy';
import type { Selection } from './contributors';

export function statementDigest(report: Calculation) {
  const broker = report.reconciliation;
  const source = broker && selectedBrokerSources(report)?.get(broker.statementId);
  return source &&
    !source.conflict &&
    typeof source.sha256 === 'string' &&
    snapshotIdPattern.test(source.sha256)
    ? source.sha256
    : null;
}

export function StatementLink({
  line,
  group,
  start,
  lang,
}: {
  line: number;
  group: string;
  start: number;
  lang: Lang;
}) {
  return (
    <a
      className="schedule-source"
      id={'statement-line-' + line}
      href={'?group=' + group + '&offset=' + start + '&statementLine=' + line + '#statement-source'}
    >
      {scheduleCopy(lang).viewSource} · {line}
    </a>
  );
}

// Never select an upload by URL. Check the entire normalized snapshot against
// the pinned bytes before taking one physical CSV line from the saved report.
async function readSource(report: Calculation, userId: string, line: number, digest: string) {
  const broker = report.reconciliation!;
  try {
    const backend = getBackend();
    const statement = await backend.getStatement(userId, broker.statementId);
    if (
      !statement ||
      statement.id !== broker.statementId ||
      statement.accountName !== broker.accountName ||
      statement.taxYear !== report.taxYear ||
      statement.sha256 !== digest ||
      statement.lineCount !== broker.lines.length ||
      !Array.isArray(statement.lines)
    )
      return null;
    await verifyStatementSource(backend, userId, statement);
    const sources = new Set(broker.lines.map((row) => row.sourceLine));
    if (statement.lines.some((row) => !sources.delete(row.sourceLine)) || sources.size) return null;
    return statement.lines.find((row) => row.sourceLine === line) ?? null;
  } catch {
    return null;
  }
}

function Fields({ row, lang }: { row: BrokerStatementLine; lang: Lang }) {
  const t = brokerCopy(lang);
  const fields = [
    [t.kind, t.statuses[row.kind]],
    [t.asset, row.asset],
    [t.quantity, row.quantity],
    [t.acquired, row.dateAcquired],
    [t.sold, row.dateSold],
    [t.proceeds + ' (USD)', row.proceeds],
    [t.basis + ' (USD)', row.costBasis],
    [
      t.coverage,
      lang === 'ja'
        ? { covered: '対象', noncovered: '非対象', unknown: '不明' }[row.coverage]
        : row.coverage,
    ],
    [t.basisReported, row.basisReported === null ? null : row.basisReported ? t.yes : t.no],
  ] as const;
  return (
    <dl>
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <bdi>{value ?? t.missing}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export async function sourcePanel(
  report: Calculation,
  userId: string,
  lang: Lang,
  selection: Selection,
  digest: string | null,
  page: { group: string; start: number; lines: (number | string)[] } | null,
) {
  const { statementLine, sale, excludedSale } = selection;
  if (statementLine === undefined) return null;
  const copy = scheduleCopy(lang);
  if (
    !page ||
    !digest ||
    sale !== undefined ||
    excludedSale !== undefined ||
    typeof statementLine !== 'string' ||
    !/^[1-9]\d{0,8}$/.test(statementLine) ||
    !page.lines.includes(Number(statementLine))
  ) {
    return (
      <p className="schedule-browse" role="alert" id="statement-source">
        {copy.invalid}
      </p>
    );
  }
  const row = await readSource(report, userId, Number(statementLine), digest);
  return (
    <section className="schedule-browse schedule-evidence" id="statement-source" tabIndex={-1}>
      <h2>
        {copy.lineNumber} {statementLine}
      </h2>
      {row ? (
        <>
          <p>{copy.archived}</p>
          <Fields row={row} lang={lang} />
          <p>
            SHA-256 <code>{digest}</code>
          </p>
        </>
      ) : (
        <p role="alert">{copy.sourceUnavailable}</p>
      )}
      <a
        className="schedule-source"
        href={'?group=' + page.group + '&offset=' + page.start + '#statement-line-' + statementLine}
      >
        {copy.returnLine} · {statementLine}
      </a>
    </section>
  );
}
