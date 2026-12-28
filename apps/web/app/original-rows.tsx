import {
  bitflyerAssetLockReviews,
  jpIncreaseReviews,
  firstExtraColumn,
  coinbaseConversionReviewLines,
  coinbaseDuplicateColumns,
  coinbaseMissingValuationCurrencyLines,
  coinbaseUnitConflictReviews,
} from '@svdt/importers';
import type { EventRow } from '../lib/api-types';
import { t, type Lang } from '../lib/i18n';
import { WarningLine } from './import/warning-rows';

export function OriginalRows({
  row,
  lang,
}: {
  row: Pick<EventRow, 'filename' | 'sourceRows'> & { importerId?: string; importId?: string };
  lang: Lang;
}) {
  const tr = t(lang).tx;
  const source = row.sourceRows;
  const repeated = source ? coinbaseDuplicateColumns(row.importerId, source.header) : [];
  const width =
    source?.rows.reduce((n, record) => Math.max(n, record.fields.length), source.header.length) ??
    0;
  return (
    <section className="card">
      <h2>{tr.originalRows}</h2>
      {source?.rows.map(({ line, fields }) => {
        const column = firstExtraColumn(fields, source.header.length);
        return column === undefined ? null : (
          <p className="notice warn" key={line}>
            {tr.extraValues(line, column)}
          </p>
        );
      })}
      {repeated.length > 0 && (
        <p className="notice warn">{tr.coinbaseDuplicateColumns(repeated.join(', '))}</p>
      )}
      {source &&
        jpIncreaseReviews(row.importerId, source).map(({ line, code }) => (
          <p className="notice warn" key={line}>
            {code === 'jp_ambiguous_increase'
              ? tr.ambiguousIncrease(line)
              : tr.negativeIncrease(line)}
          </p>
        ))}
      {source &&
        bitflyerAssetLockReviews(row.importerId, source).map(({ line, code }) => (
          <p className="notice warn" key={line}>
            {code === 'bitflyer_ambiguous_remarks'
              ? tr.assetLockAmbiguous(line)
              : tr.assetLockReview(line)}
          </p>
        ))}
      {source &&
        coinbaseConversionReviewLines(row.importerId, source).map((line) => (
          <p className="notice warn" key={line}>
            {tr.coinbaseConversionReview(line)}
          </p>
        ))}
      {source &&
        coinbaseMissingValuationCurrencyLines(row.importerId, source).map((line) => (
          <p className="notice warn" key={line}>
            {tr.coinbaseMissingValuationCurrency(line)}
          </p>
        ))}
      {source &&
        coinbaseUnitConflictReviews(row.importerId, source).map(
          ({ line, field, unit, reference, expected }) => (
            <p className="notice warn" key={`${line}-${field}-${reference}`}>
              {tr.coinbaseUnitConflict(line, field, unit, reference, expected.join(' / '))}
            </p>
          ),
        )}
      {source ? (
        <div className="table-wrap">
          <table>
            {row.filename && <caption>{row.filename}</caption>}
            <thead>
              <tr>
                <th scope="col">{tr.csvLine}</th>
                {Array.from({ length: width }, (_, i) => (
                  <th key={i} scope="col">
                    {source.header[i] || tr.csvColumn(i + 1)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {source.rows.map((record) => (
                <tr key={record.line}>
                  <th scope="row">
                    <WarningLine line={record.line} importId={row.importId} lang={lang} compact />
                  </th>
                  {record.fields.map((field, i) => (
                    <td key={i} style={{ whiteSpace: 'pre-wrap' }}>
                      {i >= source.header.length && field.trim() ? <mark>{field}</mark> : field}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">{tr.sourceUnavailable}</p>
      )}
    </section>
  );
}
