'use client';

import { useEffect, useState } from 'react';
import {
  canonicalColumns,
  decodeText,
  normalizeHeader,
  parseCsvRecords,
  type ColumnMapping,
} from '@svdt/importers';
import { t, type Lang } from '../../lib/i18n';
import { MAX_BYTES } from '../../lib/import-limits';

export interface SavedMapping {
  id: string;
  label: string;
  mapping: ColumnMapping;
}

export function ColumnMapper({
  file,
  saved,
  lang,
}: {
  file: File | null;
  saved: SavedMapping[];
  lang: Lang;
}) {
  const tr = t(lang).importPage;
  const [headers, setHeaders] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [preset, setPreset] = useState('');

  useEffect(() => {
    let current = true;
    async function readHeader() {
      if (!file || file.size > MAX_BYTES) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const [first] = parseCsvRecords(decodeText(bytes).text, 1);
      if (!first) throw new Error();
      const seen = new Set<string>(),
        duplicates = new Set<string>();
      for (const field of first.fields.map(normalizeHeader)) {
        if (seen.has(field)) duplicates.add(field);
        seen.add(field);
      }
      const usable = [...seen].filter((h) => h && h.length <= 128 && !duplicates.has(h));
      if (!usable.length) throw new Error();
      if (current) {
        setHeaders(usable);
        setMapping(
          Object.fromEntries(
            canonicalColumns
              .filter((field) => usable.includes(field))
              .map((field) => [field, field]),
          ),
        );
      }
    }
    readHeader().catch(() => {
      if (current) setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [file]);

  return (
    <fieldset className="column-mapper">
      <legend>{tr.customFormat}</legend>
      <p className="small muted">{tr.mappingHint}</p>
      {file && file.size > MAX_BYTES && <p role="alert">{tr.errors.tooLarge}</p>}
      {failed && <p role="alert">{tr.errors.invalidMapping}</p>}
      {saved.length > 0 && (
        <label>
          {tr.reuseMapping}
          <select
            value={preset}
            disabled={!headers.length}
            onChange={(e) => {
              setPreset(e.target.value);
              setMapping(saved.find((item) => item.id === e.target.value)?.mapping ?? {});
            }}
          >
            <option value="">{tr.newMapping}</option>
            {saved.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <datalist id="csv-source-columns">
        {headers.slice(0, 256).map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="mapping-fields">
        {canonicalColumns.map((field) => {
          const selected = mapping[field] ?? '';
          const required = field === 'timestamp' || field === 'type';
          const missing = !!selected && !headers.includes(selected);
          return (
            <label key={field}>
              <span>
                {tr.mappingLabels[field]} {required && <strong>*</strong>}
              </span>
              <input
                value={selected}
                required={required}
                list="csv-source-columns"
                autoComplete="off"
                placeholder={required ? tr.chooseColumn : tr.skipColumn}
                aria-invalid={missing}
                ref={(input) => {
                  input?.setCustomValidity(missing ? tr.errors.invalidMapping : '');
                }}
                onChange={(e) => {
                  const next = { ...mapping };
                  if (e.target.value) next[field] = e.target.value;
                  else delete next[field];
                  setPreset('');
                  setMapping(next);
                }}
              />
              {missing && <span className="hint">{tr.missingColumn}</span>}
            </label>
          );
        })}
      </div>
      <input type="hidden" name="columnMapping" value={JSON.stringify(mapping)} />
    </fieldset>
  );
}
