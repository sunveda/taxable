import { t, type Lang } from '../../../../../lib/i18n';
import { PrintButton } from '../ledger-print/print-button';
import { scheduleCopy } from './copy';
import type { groupRows } from './contributors';
import { scheduleLine } from './review';

function calendarDay(day: string) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

export function GroupSheet({
  group,
  id,
  lang,
  issues,
}: {
  group: ReturnType<typeof groupRows>;
  id: string;
  lang: Lang;
  issues: number;
}) {
  const tr = t(lang).report;
  const copy = scheduleCopy(lang);
  const summary = '/report/saved/' + id + '/schedule-d-print';
  if (
    !group ||
    group.rows.some(
      ({ columns: c }) =>
        typeof c.description !== 'string' ||
        !c.description.trim() ||
        !calendarDay(c.dateSold) ||
        !c.dateSold.startsWith('2025-') ||
        (c.dateAcquired !== 'VARIOUS' &&
          (!calendarDay(c.dateAcquired) || c.dateAcquired > c.dateSold)),
    )
  )
    return (
      <>
        <h1>{copy.sheet}</h1>
        <p role="alert">{copy.unavailable}</p>
        <a href={summary}>{copy.title}</a>
      </>
    );
  const { subtotal, rows } = group;
  const statement = 'status' in subtotal;
  const proposal = statement && subtotal.status === 'verify_basis_correction';
  const stage = proposal ? copy.proposals : statement ? copy.statement : copy.confirmed;
  const heading = copy.draft + ' · 2025 Form 8949 ' + copy.box + ' ' + subtotal.box + ' · ' + stage;
  const headers = [
    statement ? copy.lineNumber : '#',
    '(a) ' + copy.description,
    '(b) ' + tr.acquiredAt,
    '(c) ' + tr.disposedAt,
    '(d) ' + tr.proceeds,
    '(e) ' + tr.costBasis,
    '(f) ' + copy.code,
    '(g) ' + copy.adjustment,
    '(h) ' + tr.gain,
  ];
  function cell(value: string | null, column: number) {
    return (
      <td key={column} className={column >= 4 && column !== 6 ? 'num' : undefined}>
        <span className="ledger-mobile-label" aria-hidden="true">
          {headers[column]}
        </span>
        <bdi>{value ?? '—'}</bdi>
      </td>
    );
  }
  return (
    <article className="ledger-print schedule-sheet">
      <div className="ledger-tools">
        <a href={summary + '#subtotal-' + subtotal.key}>{copy.back}</a>
        <PrintButton label={tr.printLedger.print} />
      </div>
      <h1>
        {copy.sheet} · {copy.box} {subtotal.box}
      </h1>
      <p>{copy.warning}</p>
      {proposal && (
        <p>
          <strong>{copy.verifySheet}</strong>
        </p>
      )}
      <p>
        {tr.reportId} <code>{id}</code>
        <br />
        {tr.printLedger.issues} · {issues} · {copy.rows} · {rows.length}
      </p>
      <div className="ledger-scroll" role="region" aria-label={heading} tabIndex={0}>
        <table aria-label={heading}>
          <colgroup>
            <col className="ledger-index" />
            <col className="ledger-asset" />
            <col span={4} />
            <col className="ledger-index" />
            <col span={2} />
          </colgroup>
          <thead>
            <tr>
              <th colSpan={9}>
                {heading} · USD · {id.slice(0, 12)} · Schedule D {copy.line}{' '}
                {scheduleLine[subtotal.box]}
              </th>
            </tr>
            <tr>
              {headers.map((label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ source, columns: c }, i) => {
              const number = typeof source === 'number' ? source : i + 1;
              return (
                <tr key={source}>
                  <th scope="row">
                    <span className="ledger-mobile-label" aria-hidden="true">
                      {headers[0]}
                    </span>
                    {number}
                  </th>
                  {[
                    c.description,
                    c.dateAcquired,
                    c.dateSold,
                    c.proceeds,
                    c.costBasis,
                    c.adjustmentCode,
                    c.adjustment,
                    c.gain,
                  ].map((v, k) => cell(v, k + 1))}
                </tr>
              );
            })}
            <tr className="ledger-total">
              <th scope="row" colSpan={4}>
                {copy.subtotal} ({rows.length})
              </th>
              {cell(subtotal.proceeds, 4)}
              {cell(subtotal.costBasis, 5)}
              <td aria-hidden="true" />
              {cell(subtotal.adjustment, 7)}
              {cell(subtotal.gain, 8)}
            </tr>
          </tbody>
        </table>
      </div>
    </article>
  );
}
