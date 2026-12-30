import Link from 'next/link';
import { WorksheetLink } from '../worksheet-link';
import { SavedScope } from '../figures/total-detail';
import { dec, Decimal, sum } from '@svdt/domain';
import type { Calculation } from '../../../../../lib/api-types';
import { verifiedPrintReport } from '../verified-print-report';
import { getSession } from '../../../../../lib/session';
import { t } from '../../../../../lib/i18n';
import { PrintButton } from './print-button';
import './ledger.css';

const fields = ['proceeds', 'costBasis', 'gain'] as const;
function amount(value: string) {
  return typeof value === 'string' && /^-?\d{1,55}(?:\.\d{1,2})?$/.test(value);
}

function validDate(value: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const day = new Date(value + 'T00:00:00Z');
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
}

// Use only the already rounded ledger lines. Broker worksheets and unrounded
// disposal totals are separate evidence and must never be added to these sums.
function printableParts(report: Calculation) {
  const { summary, disposals } = report;
  if (
    report.rulePack?.id !== 'us' ||
    report.reportingCurrency !== 'USD' ||
    !Number.isInteger(report.taxYear) ||
    !Array.isArray(report.issues) ||
    summary?.model !== 'us_capital_gains' ||
    !Array.isArray(summary.form8949) ||
    !summary.form8949.length ||
    !Array.isArray(disposals) ||
    summary.form8949.length !== disposals.length
  )
    return null;
  const ids = new Set(disposals.map((d) => d?.id));
  if (ids.size !== disposals.length) return null;
  const lines = summary.form8949.map((line, index) => ({ ...line, number: index + 1 }));
  for (const line of lines) {
    if (
      !['I', 'II'].includes(line.part) ||
      typeof line.disposalId !== 'string' ||
      !line.disposalId ||
      !ids.delete(line.disposalId) ||
      typeof line.description !== 'string' ||
      !line.description.trim() ||
      !validDate(line.dateSold) ||
      (line.dateAcquired !== 'VARIOUS' && !validDate(line.dateAcquired)) ||
      !fields.every((field) => amount(line[field])) ||
      !dec(line.proceeds).minus(line.costBasis).eq(line.gain)
    )
      return null;
  }
  const parts = (['partI', 'partII'] as const).map((key) => ({
    key,
    lines: lines.filter((line) => line.part === (key === 'partI' ? 'I' : 'II')),
    totals: summary.form8949Totals?.[key],
  }));
  for (const { lines, totals } of parts) {
    if (
      !totals ||
      !fields.every(
        (field) =>
          amount(totals[field]) && sum(lines.map((line) => dec(line[field]))).eq(totals[field]),
      )
    )
      return null;
  }
  return parts;
}

// Inputs have up to 60 whole and 120 fractional digits. Retain all of
// them plus headroom for summing the entire array, even for offsetting lines.
const ExactGain = Decimal.clone({ precision: 200 });

// A ledger part can be compared with a term bucket only when both cover the
// very same disposals. Match by ID even if the recorded arrays differ in order.
function gainComparison(
  report: Calculation,
  parts: NonNullable<ReturnType<typeof printableParts>>,
) {
  const summary = report.summary;
  if (summary.model !== 'us_capital_gains') return null;
  const valid = (value: unknown): value is string =>
    typeof value === 'string' && /^-?\d{1,60}(?:\.\d{1,120})?$/.test(value);
  const comparison = [];
  for (const { key, lines, totals } of parts) {
    const bucket = key === 'partI' ? 'shortTerm' : 'longTerm';
    const gain = summary[bucket]?.gain;
    if (!valid(gain)) return null;
    const ids = new Set(lines.map((line) => line.disposalId));
    const records = report.disposals.filter((d) =>
      bucket === 'longTerm' ? d.term === 'long' : d.term !== 'long',
    );
    if (
      records.length !== ids.size ||
      records.some(
        (d) =>
          !ids.has(d.id) ||
          (d.term !== 'short' && d.term !== 'long' && d.term !== null) ||
          !valid(d.gain),
      )
    )
      return null;
    if (!sum(records.map((d) => dec(d.gain))).eq(gain)) return null;
    const rounded = new ExactGain(totals.gain);
    const difference = rounded.minus(gain);
    const byId = new Map(records.map((d) => [d.id, d.gain]));
    const changes = lines.flatMap((line) => {
      const before = byId.get(line.disposalId)!;
      const delta = new ExactGain(line.gain).minus(before);
      return delta.isZero()
        ? []
        : [
            {
              number: line.number,
              description: line.description,
              before,
              after: dec(line.gain).toFixed(2),
              delta,
            },
          ];
    });
    const exact = changes.reduce((acc, row) => acc.plus(row.delta), new ExactGain(0));
    changes.sort((a, b) => b.delta.abs().cmp(a.delta.abs()) || a.number - b.number);
    comparison.push({
      changes: exact.eq(difference) ? changes : null,
      bucket,
      gain,
      rounded: rounded.toFixed(2),
      difference: difference.toFixed(),
    });
  }
  return comparison;
}

export default async function LedgerPrint({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId, lang } = await getSession();
  const tr = t(lang).report;
  const copy = tr.printLedger;
  const unavailable = (
    <>
      <h1>{copy.title}</h1>
      <p role="alert">{copy.unavailable}</p>
      <Link href="/report/saved">{tr.history}</Link>
    </>
  );
  const report = await verifiedPrintReport(userId, id);
  if (!report) return unavailable;
  const parts = printableParts(report);
  if (!parts) return unavailable;
  const comparison = gainComparison(report, parts);
  return (
    <article className="ledger-print">
      <div className="ledger-tools">
        <Link prefetch={false} href={'/report/saved/' + id + '/figures?section=summary%2Fform8949'}>
          {tr.figures}
        </Link>
        <Link prefetch={false} href={'/report/saved/' + id + '/issues'}>
          {tr.archivedQueue} ({report.issues.length})
        </Link>
        <PrintButton label={copy.print} />
      </div>
      <SavedScope
        lang={lang}
        jurisdiction={report.rulePack.id}
        taxYear={report.taxYear}
        timeZone={report.timeZone}
      />
      <h1>
        {report.taxYear} · {copy.title}
      </h1>
      <p>
        {tr.reportId} <code>{id}</code>
      </p>
      <p>
        {copy.scope} {tr.savedNetProceeds}
      </p>
      <p>
        <strong>
          {copy.issues} · {report.issues.length}
        </strong>
      </p>
      {comparison ? (
        <section className="ledger-gains">
          <h2>{copy.compare} · USD</h2>
          <p>{copy.explain}</p>
          <div>
            {comparison.map(({ bucket, gain, rounded, difference, changes }) => {
              const label = bucket === 'shortTerm' ? tr.shortPart : tr.longPart;
              return (
                <section key={bucket}>
                  <h3>{label}</h3>
                  <dl>
                    <dt>{copy.before}</dt>
                    <dd>
                      <WorksheetLink
                        id={id}
                        path={'/summary/' + bucket + '/gain'}
                        label={label + ' · ' + copy.before + ' · ' + gain + ' USD'}
                      >
                        {gain}
                      </WorksheetLink>
                    </dd>
                    <dt>{copy.after}</dt>
                    <dd>{rounded}</dd>
                    <dt>{copy.difference}</dt>
                    <dd>{difference}</dd>
                  </dl>
                  {changes === null ? (
                    <p className="ledger-deltas">{copy.unmatchedDifferences}</p>
                  ) : changes.length === 0 ? (
                    <p className="ledger-deltas">{copy.noDifferences}</p>
                  ) : (
                    <details className="ledger-deltas">
                      <summary>
                        {copy.differences} ({changes.length})
                      </summary>
                      <p>{copy.byMagnitude}</p>
                      <ol>
                        {changes.map(({ number, description, before, after, delta }) => (
                          <li key={number}>
                            <a href={'#worksheet-/summary/form8949/' + (number - 1) + '/gain'}>
                              #{number} · {description}
                            </a>
                            <strong>
                              {delta.isPositive() ? '+' : ''}
                              {delta.toFixed()} USD
                            </strong>
                            <span>
                              {before} → {after} USD
                            </span>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </section>
              );
            })}
          </div>
        </section>
      ) : (
        <p>{copy.noComparison}</p>
      )}
      {parts.map(({ key, lines, totals }) => {
        const label = key === 'partI' ? tr.shortPart : tr.longPart;
        return (
          <div key={key} className="ledger-scroll" role="region" aria-label={label} tabIndex={0}>
            <table aria-label={label}>
              <colgroup>
                <col className="ledger-index" />
                <col className="ledger-asset" />
                <col span={5} />
              </colgroup>
              <thead>
                <tr>
                  <th colSpan={7}>
                    {copy.draft} · {report.taxYear} · {label} · USD · {id.slice(0, 12)}
                  </th>
                </tr>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">{tr.asset}</th>
                  <th scope="col">{tr.acquiredAt}</th>
                  <th scope="col">{tr.disposedAt}</th>
                  {fields.map((field) => (
                    <th scope="col" className="num" key={field}>
                      {tr[field]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.disposalId}>
                    <th scope="row">
                      <span aria-hidden="true" className="ledger-mobile-label">
                        #
                      </span>
                      {line.number}
                    </th>
                    <td>
                      <span aria-hidden="true" className="ledger-mobile-label">
                        {tr.asset}
                      </span>
                      {line.description}
                    </td>
                    <td>
                      <span aria-hidden="true" className="ledger-mobile-label">
                        {tr.acquiredAt}
                      </span>
                      {line.dateAcquired}
                    </td>
                    <td>
                      <span aria-hidden="true" className="ledger-mobile-label">
                        {tr.disposedAt}
                      </span>
                      {line.dateSold}
                    </td>
                    {fields.map((field) => (
                      <td key={field} className="num">
                        <span aria-hidden="true" className="ledger-mobile-label">
                          {tr[field]}
                        </span>
                        <WorksheetLink
                          id={id}
                          path={'/summary/form8949/' + (line.number - 1) + '/' + field}
                          label={
                            '#' +
                            line.number +
                            ' · ' +
                            tr[field] +
                            ' · ' +
                            dec(line[field]).toFixed(2) +
                            ' USD'
                          }
                        >
                          {dec(line[field]).toFixed(2)}
                        </WorksheetLink>
                      </td>
                    ))}
                  </tr>
                ))}
                <tr className="ledger-total">
                  <th colSpan={4} scope="row">
                    {copy.total} ({lines.length})
                  </th>
                  {fields.map((field) => (
                    <td key={field} className="num">
                      <span aria-hidden="true" className="ledger-mobile-label">
                        {tr[field]}
                      </span>
                      <WorksheetLink
                        id={id}
                        path={'/summary/form8949Totals/' + key + '/' + field}
                        label={
                          label + ' · ' + tr[field] + ' · ' + dec(totals[field]).toFixed(2) + ' USD'
                        }
                      >
                        {dec(totals[field]).toFixed(2)}
                      </WorksheetLink>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        );
      })}
    </article>
  );
}
