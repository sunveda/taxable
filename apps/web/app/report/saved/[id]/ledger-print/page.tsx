import Link from 'next/link';
import { dec, sum } from '@svdt/domain';
import { type Calculation, snapshotIdPattern } from '../../../../../lib/api-types';
import { getBackend } from '../../../../../lib/backend';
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

export default async function LedgerPrint({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId, lang } = await getSession();
  const tr = t(lang).report;
  const copy = tr.printLedger;
  const backend = getBackend();
  const unavailable = (
    <>
      <h1>{copy.title}</h1>
      <p role="alert">{copy.unavailable}</p>
      <Link href="/report/saved">{tr.history}</Link>
    </>
  );
  if (backend.mode === 'demo' || !snapshotIdPattern.test(id)) return unavailable;
  const report = await backend
    .downloadSavedCalculation(userId, id, true)
    .then((response) =>
      response.status === 200 ? (response.json() as Promise<Calculation>) : null,
    )
    .catch(() => null);
  if (!report || report.provenance?.reportId !== id) return unavailable;
  const parts = printableParts(report);
  if (!parts) return unavailable;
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
                        {dec(line[field]).toFixed(2)}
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
                      {dec(totals[field]).toFixed(2)}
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
