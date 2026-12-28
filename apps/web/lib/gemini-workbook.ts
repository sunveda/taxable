import { unzipSync } from 'fflate';
import { SaxesParser, type SaxesTagNS } from 'saxes';
import { dec } from '@svdt/domain';
import { csvImporters, geminiWorkbookFields } from '@svdt/importers';
import type { WorkbookLocations } from './workbook-locations';
import { maxImportBytes } from './upload-limits';

export const geminiFormat = 'gemini.exchange.csv.v1';
export type WorkbookResult =
  | { ok: true; csv: string; rows: number; locations: WorkbookLocations }
  | {
      ok: false;
      error:
        | 'workbookInvalid'
        | 'workbookLayout'
        | 'workbookSize'
        | 'workbookFormula'
        | 'workbookColumns';
    };
const xmlLimit = 24 * 1024 * 1024;
const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNS = 'http://schemas.openxmlformats.org/package/2006/relationships';
function invalid(): never {
  throw new Error('Invalid workbook');
}
class LayoutError extends Error {}
class SizeError extends Error {}
class FormulaError extends Error {}
class ColumnError extends Error {}

function archive(data: Uint8Array) {
  if (data.length > maxImportBytes) throw new SizeError();
  if (data.length < 22 || data[0] !== 80 || data[1] !== 75) invalid();
  let bytes = 0,
    count = 0;
  const selected = new Map<string, number>();
  const files = unzipSync(data, {
    filter({ name, originalSize, size, compression }) {
      if (++count > 256) throw new SizeError();
      if (
        !/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(
          name,
        )
      )
        return false;
      if (
        selected.has(name) ||
        !Number.isSafeInteger(originalSize) ||
        originalSize < 0 ||
        (compression === 0 && size !== originalSize)
      )
        invalid();
      bytes += originalSize;
      if (bytes > xmlLimit) throw new SizeError();
      selected.set(name, originalSize);
      return true;
    },
  });
  return (name: string) => {
    const file = files[name];
    if (!file || file.byteLength !== selected.get(name)) invalid();
    return new TextDecoder('utf-8', { fatal: true }).decode(file);
  };
}

// No DOM, external relationships or formula evaluation. Parse only the selected XML parts.
function readXml(
  xml: string,
  namespace: string,
  root: string,
  open: (tag: SaxesTagNS, parent?: string) => void,
  close?: (name: string) => void,
  text?: (value: string, name: string) => void,
) {
  const parser = new SaxesParser({ xmlns: true });
  const stack: string[] = [];
  parser.on('doctype', invalid);
  parser.on('opentag', (tag) => {
    if (!stack.length && tag.local !== root) invalid();
    if (stack.length >= 40) throw new SizeError();
    if (tag.uri !== namespace) invalid();
    open(tag, stack.at(-1));
    stack.push(tag.local);
  });
  parser.on('closetag', (tag) => {
    close?.(tag.local);
    stack.pop();
  });
  const chars = (s: string) => {
    if (stack.length) text?.(s, stack.at(-1)!);
  };
  parser.on('text', chars);
  parser.on('cdata', chars);
  parser.write(xml).close();
}

function worksheet(read: ReturnType<typeof archive>) {
  let date1904 = false,
    relation = '',
    path = '';
  readXml(read('xl/workbook.xml'), sheetNS, 'workbook', ({ local, attributes }, parent) => {
    if (local === 'workbookPr') {
      const raw = attributes.date1904?.value ?? '0';
      if (!['0', '1', 'true', 'false'].includes(raw)) invalid();
      date1904 = raw === '1' || raw === 'true';
    }
    if (local === 'sheet') {
      if (relation || parent !== 'sheets' || (attributes.state?.value ?? 'visible') !== 'visible')
        throw new LayoutError();
      relation =
        Object.values(attributes).find((a) => a.local === 'id' && a.uri === relNS)?.value ||
        invalid();
    }
  });
  if (!relation) throw new LayoutError();
  readXml(
    read('xl/_rels/workbook.xml.rels'),
    packageNS,
    'Relationships',
    ({ local, attributes }) => {
      if (local !== 'Relationship' || attributes.Id?.value !== relation) return;
      if (
        path ||
        attributes.Type?.value !== relNS + '/worksheet' ||
        (attributes.TargetMode?.value ?? 'Internal') !== 'Internal'
      )
        invalid();
      const target = attributes.Target?.value ?? '';
      if (!/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target)) invalid();
      path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    },
  );
  if (!path) invalid();
  return { xml: read(path), date1904 };
}

function sharedStrings(xml: string) {
  const strings: string[] = [];
  let item: string | undefined;
  readXml(
    xml,
    sheetNS,
    'sst',
    ({ local }, parent) => {
      if (local === 'si') {
        if (parent !== 'sst') invalid();
        item = '';
      }
      if (local === 'rPh') throw new LayoutError();
    },
    (name) => {
      if (name === 'si') {
        if (item === undefined) invalid();
        if (item.length > 32767 || strings.length >= 200000) throw new SizeError();
        strings.push(item);
        item = undefined;
      }
    },
    (s, name) => {
      if (name === 't' && item !== undefined) item += s;
    },
  );
  return strings;
}

function column(ref: string, row: number) {
  const parts = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref);
  if (!parts || Number(parts[2]) !== row) invalid();
  let index = 0;
  for (const c of parts[1]!) index = index * 26 + c.charCodeAt(0) - 64;
  if (index > 512) throw new SizeError();
  return index - 1;
}

function cellText(
  raw: string,
  type: string,
  heading: string | undefined,
  date1904: boolean,
  strings: () => string[],
) {
  if (type === 'inlineStr' || type === 'str') return raw;
  if (!raw) return '';
  if (type === 's') {
    if (!/^\d{1,7}$/.test(raw)) invalid();
    return strings()[Number(raw)] ?? invalid();
  }
  if (type !== 'n' || !/^-?(?:\d{1,80}(?:\.\d{0,80})?|\.\d{1,80})(?:[eE][+-]?\d{1,2})?$/.test(raw))
    invalid();
  // Preserve the original digit string for identifiers. Reject rounded display formats.
  if (heading?.endsWith(' ID') || heading?.endsWith(' Output') || heading === 'Tx Hash') {
    if (!/^\d+$/.test(raw)) throw new LayoutError();
    return raw;
  }
  const value = dec(raw);
  if (heading === 'Date') {
    if (!value.isInteger() || value.lt(date1904 ? 0 : 61) || value.gt(2958465)) invalid();
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const iso = new Date(epoch + Number(raw) * 86400000).toISOString();
    if (iso.length !== 24) invalid();
    return iso.slice(0, 10);
  }
  if (heading === 'Time (UTC)') {
    if (value.lt(0) || value.gte(1)) invalid();
    const ms = value.times(86400000).round().toNumber();
    if (ms >= 86400000) invalid();
    return new Date(ms).toISOString().slice(11, 23);
  }
  return value.toFixed();
}

function quote(value: string) {
  return /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

function convert(data: Uint8Array) {
  const read = archive(data);
  const { xml, date1904 } = worksheet(read);
  let dictionary: string[] | undefined;
  const strings = () => (dictionary ??= sharedStrings(read('xl/sharedStrings.xml')));
  const required = csvImporters.find((x) => x.id === geminiFormat)!.requiredColumns;
  let headings: string[] | undefined;
  let keep: number[] = [];
  let review: number[] = [];
  let row: string[] | undefined;
  let index = 0,
    position = -1,
    cell: string | undefined,
    hasValue = false,
    type = '',
    sheetData = false;
  const lines: string[] = [];
  let outputSize = 0;
  let startLine = 1;
  const locations: WorkbookLocations = { csvLines: [], sheetRows: [] };
  const encoder = new TextEncoder();
  function append(values: string[]) {
    // A short shared-string reference can occur hundreds of times in a single row.
    let remaining = maxImportBytes - outputSize;
    for (const key of keep) {
      remaining -= values[key]?.length ?? 0;
      if (remaining < 0) throw new SizeError();
    }
    const line = keep.map((i) => quote(values[i] ?? '')).join(',') + '\r\n';
    outputSize += encoder.encode(line).length;
    if (outputSize > maxImportBytes) throw new SizeError();
    // Track the physical first line of each record, including the header.
    // CRLF is one break, including inside quoted fields.
    locations.csvLines.push(startLine);
    locations.sheetRows.push(index);
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '\n' || (line[i] === '\r' && line[i + 1] !== '\n')) startLine++;
    }
    lines.push(line);
  }
  function record(values: string[]) {
    if (!values.some((x) => x.trim())) return;
    if (!headings) {
      const names = values.map((x) => x.trim());
      if (
        !required.every((name) => names.includes(name)) ||
        names.includes('') ||
        new Set(names).size !== names.length
      )
        throw new LayoutError();
      headings = names;
      const layout = geminiWorkbookFields(names);
      if (!layout.hasAmount) throw new LayoutError();
      keep = layout.keep;
      review = layout.review;
      append(names);
    } else {
      if (values.length > headings.length && values.slice(headings.length).some(Boolean))
        throw new LayoutError();
      if (review.some((i) => values[i]?.trim())) throw new ColumnError();
      if (!keep.some((i) => values[i]?.trim())) throw new LayoutError();
      append(values);
    }
  }
  readXml(
    xml,
    sheetNS,
    'worksheet',
    ({ local, attributes }, parent) => {
      if (local === 'f') throw new FormulaError();
      if (local === 'rPh' || local === 'mergeCell') throw new LayoutError();
      if (local === 'sheetData') {
        if (sheetData || parent !== 'worksheet') invalid();
        sheetData = true;
      }
      if (local === 'row') {
        const number = Number(attributes.r?.value);
        if (parent !== 'sheetData' || !Number.isSafeInteger(number) || number <= index) invalid();
        index = number;
        row = [];
        position = -1;
      }
      if (local === 'v') {
        if (parent !== 'c' || hasValue || type === 'inlineStr') invalid();
        hasValue = true;
      }
      if (local === 't' && cell !== undefined && type !== 'inlineStr') invalid();
      if (local === 'c') {
        if (!row || parent !== 'row') invalid();
        const next = column(attributes.r?.value ?? '', index);
        if (next <= position) invalid();
        position = next;
        hasValue = false;
        cell = '';
        type = attributes.t?.value ?? 'n';
      }
    },
    (name) => {
      if (name === 'c') {
        if (!row || cell === undefined) invalid();
        while (row.length < position) row.push('');
        row.push(cellText(cell, type, headings?.[position], date1904, strings));
        cell = undefined;
      }
      if (name === 'row') {
        if (!row) invalid();
        record(row);
        row = undefined;
      }
    },
    (s, name) => {
      if (cell !== undefined && (name === 'v' || name === 't')) {
        if (cell.length + s.length > 32767) throw new SizeError();
        cell += s;
      }
    },
  );
  if (lines.length < 2) throw new LayoutError();
  return { csv: lines.join(''), rows: lines.length - 1, locations };
}

export function prepareGeminiWorkbook(data: Uint8Array): WorkbookResult {
  try {
    return { ok: true, ...convert(data) };
  } catch (error) {
    if (error instanceof ColumnError) return { ok: false, error: 'workbookColumns' };
    return {
      ok: false,
      error:
        error instanceof FormulaError
          ? 'workbookFormula'
          : error instanceof LayoutError
            ? 'workbookLayout'
            : error instanceof SizeError
              ? 'workbookSize'
              : 'workbookInvalid',
    };
  }
}
