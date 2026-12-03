import Link from 'next/link';
import { t, type Lang } from '../../../../../lib/i18n';
import type { SavedFormTotal } from '../../../../../lib/api-types';
import type { selectFormTotal } from '@svdt/tax-engine/figure-path';

export function FormTotalDetail({
  result,
  field,
  pathname,
  offset,
  lang,
}: {
  result: SavedFormTotal;
  field: NonNullable<ReturnType<typeof selectFormTotal>>['field'];
  pathname: string;
  offset: number;
  lang: Lang;
}) {
  const tr = t(lang).report;
  const path = result.path;
  return (
    <>
      <Link prefetch={false} href={{ pathname, query: { section: 'summary/form8949' } }}>
        {tr.partTotals}
      </Link>
      <p>
        {tr.reportId} <code className="figure-id">{result.reportId}</code>
      </p>
      <section className="card">
        <h2>
          {result.part === 'I' ? tr.shortPart : tr.longPart} · {tr[field]}
        </h2>
        <dl className="breakdown">
          <dt>{tr.partTotals}</dt>
          <dd>
            {result.value} {result.unit}
          </dd>
          <dt>{tr.sumOfLines}</dt>
          <dd>
            {result.lineSum} {result.unit}
          </dd>
        </dl>
        {!result.matchesRecordedLines && <p role="alert">{tr.totalMismatch}</p>}
      </section>
      <h2>{tr.contributingLines(result.totalLines)}</h2>
      {result.lines.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{tr.savedRow}</th>
                <th>{tr[field]}</th>
              </tr>
            </thead>
            <tbody>
              {result.lines.map((line) => (
                <tr key={line.path}>
                  <th scope="row">
                    {line.description}
                    <br />
                    <code>{line.disposalId}</code>
                  </th>
                  <td>
                    <Link prefetch={false} href={{ pathname, query: { path: line.path } }}>
                      {line.value} {result.unit}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{tr.noFigures}</p>
      )}
      <p>
        {offset > 0 && (
          <Link
            prefetch={false}
            href={{ pathname, query: { path, offset: Math.max(0, offset - 50) } }}
          >
            {tr.previousRows}
          </Link>
        )}{' '}
        {result.nextOffset !== null && (
          <Link prefetch={false} href={{ pathname, query: { path, offset: result.nextOffset } }}>
            {tr.nextRows}
          </Link>
        )}
      </p>
    </>
  );
}
