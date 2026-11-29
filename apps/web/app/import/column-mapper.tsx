'use client';

import { useEffect, useRef, useState } from 'react';
import {
  canonicalColumns,
  decodeText,
  normalizeHeader,
  parseCsvRecords,
  splitColumnMapping,
  type ColumnMapping,
} from '@svdt/importers';
import {
  canonicalTransactionTypes,
  maxEncodedMappingLength,
  isFixedUtcOffset,
  type CanonicalTransactionType,
} from '@svdt/domain';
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
  onEdit,
}: {
  file: File | null;
  saved: SavedMapping[];
  lang: Lang;
  onEdit: () => void;
}) {
  const tr = t(lang).importPage;
  const [headers, setHeaders] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [sample, setSample] = useState<{ header: string[]; rows: string[][] }>({
    header: [],
    rows: [],
  });
  const nextKey = useRef(0);
  const focusNewLabel = useRef<number | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [labels, setLabels] = useState<
    { key: number; source: string; type: CanonicalTransactionType | '' }[]
  >([]);
  const [preset, setPreset] = useState('');
  const [offset, setOffset] = useState('Z');

  useEffect(() => {
    let current = true;
    async function readHeader() {
      if (!file || file.size > MAX_BYTES) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = decodeText(bytes).text;
      const [first] = parseCsvRecords(text, 1);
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
        // Suggestions are optional. A malformed data row is reported with its source line by preview.
        try {
          const rows = parseCsvRecords(text, 51)
            .slice(1)
            .map((row) => row.fields);
          setSample({ header: first.fields.map(normalizeHeader), rows });
        } catch {
          /* Keep manual label entry available. */
        }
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

  const typeIndex =
    mapping.type && headers.includes(mapping.type) ? sample.header.indexOf(mapping.type) : -1;
  const suggestions = [
    ...new Set(
      sample.rows
        .map((row) => row[typeIndex]?.trim())
        .filter(
          (value): value is string =>
            !!value &&
            value.length <= 128 &&
            !canonicalTransactionTypes.some((type) => type === value.toLowerCase()),
        ),
    ),
  ];
  const transactionTypes = labels.map(({ source, type }) => ({ source: source.trim(), type }));
  const definition =
    offset !== 'Z'
      ? { version: 3, columns: mapping, transactionTypes, defaultOffset: offset }
      : labels.length
        ? { version: 2, columns: mapping, transactionTypes }
        : mapping;
  const serialized = JSON.stringify(definition);
  const tooLarge = encodeURIComponent(serialized).length > maxEncodedMappingLength;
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
              const { columns, transactionTypes, defaultOffset } = splitColumnMapping(
                saved.find((item) => item.id === e.target.value)?.mapping ?? {},
              );
              setMapping(columns);
              setOffset(defaultOffset);
              setLabels(transactionTypes.map((label) => ({ ...label, key: nextKey.current++ })));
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
      <label>
        <span id="csv-offset-label">{tr.sourceOffset}</span>
        <input
          value={offset}
          required
          aria-labelledby="csv-offset-label"
          list="csv-offsets"
          aria-describedby="csv-offset-hint"
          aria-invalid={!isFixedUtcOffset(offset)}
          ref={(input) =>
            input?.setCustomValidity(isFixedUtcOffset(offset) ? '' : tr.invalidOffset)
          }
          onChange={(event) => {
            setOffset(event.target.value);
            setPreset('');
          }}
        />
        <span className="hint" id="csv-offset-hint">
          {tr.offsetHint}
        </span>
      </label>
      <datalist id="csv-offsets">
        <option value="Z">UTC</option>
        <option value="+09:00">JST</option>
      </datalist>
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
                  input?.setCustomValidity(
                    missing
                      ? tr.errors.invalidMapping
                      : field === 'type' && tooLarge
                        ? tr.mappingTooLarge
                        : '',
                  );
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
      <fieldset className="stack">
        <legend>{tr.transactionLabels}</legend>
        <p className="small muted">{tr.transactionLabelsHint}</p>
        <datalist id="csv-type-values">
          {suggestions.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        {labels.map((label, index) => {
          const source = label.source.trim();
          const conflict =
            source &&
            (canonicalTransactionTypes.some((type) => type === source.toLowerCase()) ||
              labels.some((other) => other.key !== label.key && other.source.trim() === source));
          return (
            <div className="row" key={label.key}>
              <label>
                <span id={'csv-label-name-' + label.key}>
                  {tr.sourceLabel} {index + 1}
                </span>
                <input
                  aria-labelledby={'csv-label-name-' + label.key}
                  aria-describedby={conflict ? 'csv-label-error-' + label.key : undefined}
                  list="csv-type-values"
                  required
                  maxLength={128}
                  autoComplete="off"
                  value={label.source}
                  aria-invalid={!!conflict}
                  ref={(input) => {
                    if (input && focusNewLabel.current === label.key) {
                      focusNewLabel.current = null;
                      input.focus();
                    }
                    input?.setCustomValidity(
                      conflict || (label.source && !source) ? tr.invalidLabel : '',
                    );
                  }}
                  onChange={(e) => {
                    setPreset('');
                    setLabels(
                      labels.map((item) =>
                        item.key === label.key ? { ...item, source: e.target.value } : item,
                      ),
                    );
                  }}
                />
                {conflict && (
                  <span id={'csv-label-error-' + label.key} className="hint">
                    {tr.invalidLabel}
                  </span>
                )}
              </label>
              <label>
                {tr.importAs} {index + 1}
                <select
                  required
                  value={label.type}
                  onChange={(e) => {
                    setPreset('');
                    setLabels(
                      labels.map((item) =>
                        item.key === label.key
                          ? { ...item, type: e.target.value as CanonicalTransactionType | '' }
                          : item,
                      ),
                    );
                  }}
                >
                  <option value="">{tr.chooseType}</option>
                  {canonicalTransactionTypes.map((type) => (
                    <option key={type} value={type}>
                      {tr.typeLabels[type]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary"
                aria-label={tr.removeLabel + ' ' + (index + 1)}
                onClick={() => {
                  setPreset('');
                  setLabels(labels.filter((item) => item.key !== label.key));
                  addButton.current?.focus();
                  onEdit();
                }}
              >
                {tr.removeLabel}
              </button>
            </div>
          );
        })}
        <div>
          <button
            type="button"
            className="secondary"
            ref={addButton}
            onClick={() => {
              const key = nextKey.current++;
              focusNewLabel.current = key;
              setPreset('');
              setLabels([...labels, { key, source: '', type: '' }]);
              onEdit();
            }}
          >
            {tr.addLabel}
          </button>
        </div>
      </fieldset>
      {tooLarge && <p role="alert">{tr.mappingTooLarge}</p>}
      <input type="hidden" name="columnMapping" value={serialized} />
    </fieldset>
  );
}
