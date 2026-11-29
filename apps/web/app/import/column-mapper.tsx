'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  canonicalColumns,
  decodeText,
  normalizeHeader,
  sampleCsvRecords,
  type RawRecord,
  splitColumnMapping,
  type ColumnMapping,
} from '@svdt/importers';
import {
  csvDelimiters,
  csvDateOrders,
  type CsvDateOrder,
  maxCsvHeaderRecord,
  type CsvDelimiter,
  type CsvDecimalMark,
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
  const [delimiter, setDelimiter] = useState<CsvDelimiter>(',');
  const [decimalMark, setDecimalMark] = useState<CsvDecimalMark | ''>('');
  const [selection, setMapping] = useState<Record<string, string> | null>(null);
  const [dateOrder, setDateOrder] = useState<CsvDateOrder | ''>('');
  const [headerRecord, setHeaderRecord] = useState(1);
  const [sample, setSample] = useState<{
    file: File;
    delimiter: CsvDelimiter;
    records: RawRecord[];
  }>();
  const records =
    sample?.file === file && sample?.delimiter === delimiter ? sample.records : undefined;
  const selectedHeader = records?.[headerRecord - 1];
  const missingHeader = records?.length && !selectedHeader ? tr.missingHeader(headerRecord) : '';
  const { header, headers } = useMemo(() => {
    const header = selectedHeader?.fields.map(normalizeHeader) ?? [];
    const unique = new Set<string>();
    const duplicates = new Set<string>();
    for (const name of header) {
      if (unique.has(name)) duplicates.add(name);
      unique.add(name);
    }
    return {
      header,
      headers: [...unique].filter((name) => name && name.length <= 128 && !duplicates.has(name)),
    };
  }, [selectedHeader]);
  const mapping =
    selection ??
    Object.fromEntries(
      canonicalColumns.filter((field) => headers.includes(field)).map((field) => [field, field]),
    );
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
      const records = sampleCsvRecords(text, maxCsvHeaderRecord + 50, delimiter);
      if (current) setSample({ file, delimiter, records });
    }
    readHeader().catch(() => {
      if (current && file) setSample({ file, delimiter, records: [] });
    });
    return () => {
      current = false;
    };
  }, [file, delimiter]);

  const typeIndex =
    mapping.type && headers.includes(mapping.type) ? header.indexOf(mapping.type) : -1;
  const suggestions = [
    ...new Set(
      (records?.slice(headerRecord, headerRecord + 50) ?? [])
        .map((row) => row.fields[typeIndex]?.trim())
        .filter(
          (value): value is string =>
            !!value &&
            value.length <= 128 &&
            !canonicalTransactionTypes.some((type) => type === value.toLowerCase()),
        ),
    ),
  ];
  const transactionTypes = labels.map(({ source, type }) => ({ source: source.trim(), type }));
  const dialect = {
    columns: mapping,
    transactionTypes,
    defaultOffset: offset,
    delimiter,
    ...(decimalMark ? { decimalMark } : {}),
  };
  const definition = dateOrder
    ? { version: 6, ...dialect, headerRecord, dateOrder }
    : headerRecord !== 1
      ? { version: 5, ...dialect, headerRecord }
      : decimalMark
        ? { version: 4, ...dialect }
        : offset !== 'Z'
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
      {records && !headers.length && !missingHeader && (
        <p role="alert">{tr.errors.invalidMapping}</p>
      )}
      {saved.length > 0 && (
        <label>
          {tr.reuseMapping}
          <select
            value={preset}
            disabled={!file || file.size > MAX_BYTES}
            onChange={(e) => {
              setPreset(e.target.value);
              const {
                columns,
                transactionTypes,
                defaultOffset,
                delimiter,
                decimalMark,
                headerRecord,
                dateOrder,
              } = splitColumnMapping(
                saved.find((item) => item.id === e.target.value)?.mapping ?? {},
              );
              setDelimiter(delimiter);
              setHeaderRecord(headerRecord);
              setDateOrder(dateOrder ?? '');
              setDecimalMark(decimalMark ?? '');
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
        {tr.delimiter}
        <select
          value={delimiter}
          onChange={(e) => {
            setDelimiter(e.target.value as CsvDelimiter);
            if (!decimalMark && e.target.value !== ',') setDecimalMark('.');
            setMapping(null);
            setPreset('');
          }}
        >
          {csvDelimiters.map((value) => (
            <option key={value} value={value}>
              {tr.delimiterNames[value]}
            </option>
          ))}
        </select>
      </label>
      <label>
        {tr.headerRow}
        <select
          value={headerRecord}
          disabled={!records?.length}
          aria-invalid={!!missingHeader}
          aria-describedby={missingHeader ? 'csv-missing-header' : undefined}
          ref={(input) => input?.setCustomValidity(missingHeader)}
          onChange={(event) => {
            setHeaderRecord(Number(event.target.value));
            setPreset('');
          }}
        >
          {(!records || records.length < headerRecord) && (
            <option value={headerRecord}>{tr.recordNumber(headerRecord)}</option>
          )}
          {records?.slice(0, maxCsvHeaderRecord).map(({ line, fields }, index) => (
            <option key={index} value={index + 1}>
              {tr.line(line)} ·{' '}
              {fields
                .slice(0, 3)
                .map((value) => normalizeHeader(value).slice(0, 24))
                .join(' / ')}
            </option>
          ))}
        </select>
      </label>
      {missingHeader && (
        <p className="notice error" role="alert" id="csv-missing-header">
          {missingHeader}
        </p>
      )}
      <label>
        {tr.decimalMark}
        <select
          value={decimalMark}
          aria-describedby={decimalMark ? 'csv-number-hint' : undefined}
          onChange={(event) => {
            setDecimalMark(event.target.value as CsvDecimalMark | '');
            setPreset('');
          }}
        >
          {delimiter === ',' && <option value="">{tr.originalNumbers}</option>}
          <option value=".">{tr.decimalMarks['.']}</option>
          <option value=",">{tr.decimalMarks[',']}</option>
        </select>
      </label>
      {decimalMark && (
        <p className="hint" id="csv-number-hint">
          {tr.numberHint}
        </p>
      )}
      <label>
        {tr.dateOrder}
        <select
          value={dateOrder}
          onChange={(event) => {
            setDateOrder(event.target.value as CsvDateOrder | '');
            setPreset('');
          }}
        >
          <option value="">{tr.yearFirst}</option>
          {csvDateOrders.map((order) => (
            <option key={order} value={order}>
              {tr.dateOrders[order]}
            </option>
          ))}
        </select>
      </label>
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
              {missing && !missingHeader && <span className="hint">{tr.missingColumn}</span>}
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
