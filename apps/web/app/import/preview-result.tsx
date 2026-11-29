import { useState } from 'react';
import { describeEvent, kindLabel } from '../../lib/event-display';
import { t, type Lang } from '../../lib/i18n';
import type { PreviewResult } from './preview.worker';

const PAGE_SIZE = 25;

export function PreviewDetails({ data, lang }: { data: PreviewResult; lang: Lang }) {
  const [offset, setOffset] = useState(0);
  const { importPage: tr, tx } = t(lang);
  const count = data.warnings.length;
  return (
    <section className="card">
      <p>
        <strong>{data.name}</strong> · {data.encoding === 'utf-8' ? 'UTF-8' : 'Shift_JIS'}
      </p>
      {!data.verified && <p className="notice warn">{tr.unverifiedNote}</p>}
      <p className="row">
        <span className="badge">{tr.rows(data.stats.rows)}</span>
        <span className="badge">{tr.parsedRows(data.stats.imported)}</span>
        <span className="badge">{tr.skipped(data.stats.skipped)}</span>
      </p>
      {data.samples.length > 0 && (
        <>
          <h3>{tr.samples(data.samples.length, data.eventCount)}</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {[tx.source, tx.date, tx.account, tx.type, tx.detail].map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.samples.map((e, i) => (
                  <tr key={i}>
                    <td>{e.sourceRef ?? '—'}</td>
                    <td>{e.timestamp}</td>
                    <td>{e.kind === 'transfer' ? e.fromAccountId : e.accountId}</td>
                    <td>{kindLabel(e, lang)}</td>
                    <td>{describeEvent(e, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {count > 0 && (
        <>
          <h3>{tr.warnings}</h3>
          <p aria-live="polite">
            {tr.warningPage(offset + 1, Math.min(offset + PAGE_SIZE, count), count)}
          </p>
          <ul>
            {data.warnings.slice(offset, offset + PAGE_SIZE).map((w, i) => (
              <li key={offset + i}>
                <strong>{tr.line(w.line)}</strong> · {w.message}
              </li>
            ))}
          </ul>
          {count > PAGE_SIZE && (
            <div className="row">
              <button
                type="button"
                className="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(offset - PAGE_SIZE)}
              >
                {tr.previousWarnings}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={offset + PAGE_SIZE >= count}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                {tr.nextWarnings}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
