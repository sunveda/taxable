'use client';
import { useState, useRef } from 'react';
import { priceCopy } from '../../lib/price-snapshots';
import type { Lang } from '../../lib/i18n';
import { SnapshotForm } from '../snapshot-form';
import { savePrices, selectPrices } from './actions';

export function SelectPrices({ lang, id }: { lang: Lang; id?: string }) {
  const tr = priceCopy(lang);
  return (
    <SnapshotForm
      label={id ? tr.select : tr.clear}
      submitAction={selectPrices}
      failureMessage={tr.unavailable}
    >
      {id && <input type="hidden" name="id" value={id} />}
    </SnapshotForm>
  );
}
export function QuoteForms({ lang, currency }: { lang: Lang; currency: string }) {
  const tr = priceCopy(lang);
  const [rows, setRows] = useState([0]);
  const next = useRef(1);
  const example = {
    quotes: [
      {
        asset: 'ETH',
        currency,
        timestamp: '2025-04-01T10:00:00Z',
        unitPrice: '3000.25',
        source: 'synthetic-example',
      },
    ],
  };
  return (
    <>
      <section className="card">
        <h2>{tr.create}</h2>
        <p>{tr.instructions}</p>
        <SnapshotForm label={tr.save} submitAction={savePrices} failureMessage={tr.unavailable}>
          {rows.map((row, i) => (
            <fieldset key={row} className="stack">
              <legend>
                {tr.quote} {i + 1}
              </legend>
              <input type="hidden" name="row" value={row} />
              <label>
                {tr.asset}
                <input required name={'asset:' + row} maxLength={256} />
              </label>
              <label>
                {tr.currency}
                <input
                  required
                  name={'currency:' + row}
                  defaultValue={currency}
                  pattern="[A-Z]{3}"
                  maxLength={3}
                />
              </label>
              <label>
                {tr.time}
                <input required name={'timestamp:' + row} placeholder="YYYY-MM-DDThh:mm:ssZ" />
              </label>
              <label>
                {tr.price}
                <input required name={'unitPrice:' + row} inputMode="decimal" maxLength={128} />
              </label>
              <label>
                {tr.source}
                <input required name={'source:' + row} maxLength={256} />
              </label>
              {rows.length > 1 && (
                <div>
                  <button type="button" onClick={() => setRows(rows.filter((n) => n !== row))}>
                    {tr.remove}
                  </button>
                </div>
              )}
            </fieldset>
          ))}
          <div>
            <button type="button" onClick={() => setRows([...rows, next.current++])}>
              {tr.add}
            </button>
          </div>
        </SnapshotForm>
      </section>
      <section className="card">
        <h2>{tr.upload}</h2>
        <p>
          <a
            download="price-snapshot.json"
            href={
              'data:application/json;charset=utf-8,' +
              encodeURIComponent(JSON.stringify(example, null, 2))
            }
          >
            {tr.example}
          </a>
        </p>
        <SnapshotForm label={tr.save} submitAction={savePrices} failureMessage={tr.unavailable}>
          <label>
            {tr.file}
            <input
              name="file"
              type="file"
              required
              accept=".json,application/json"
              onChange={(e) => {
                const input = e.currentTarget;
                input.setCustomValidity(
                  (input.files?.[0]?.size ?? 0) > 4 * 1024 * 1024 ? tr.badFile : '',
                );
              }}
            />
          </label>
        </SnapshotForm>
      </section>
    </>
  );
}
