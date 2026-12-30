import { isPublicDemo } from './public-demo';
import {
  importConflictCsv,
  type ImportConflictLocation,
  planImportWrites,
  localDate,
  validLedgerPeriod,
  matchesLedgerFilters,
} from '@svdt/domain';
import { hash, randomUUID } from 'node:crypto';
import {
  savedWarningCsv,
  compareWarningLines,
  importCsv as parseCsv,
  generatedWithdrawalFees,
  ledgerExportEvents,
  ledgerExportFormat,
  parseBrokerStatement,
  writeLedgerCsv,
  writeLedgerSelection,
  readSourceRows,
  decodeText,
  linkEarlierImportEntries,
  reportTransferMatches,
  CsvInputError,
  AmbiguousFormatError,
  UnknownFormatError,
} from '@svdt/importers';
import { getRulePack } from '@svdt/rule-packs';
import {
  fingerprintReport,
  canonicalJson,
  reportCorrectionHistory,
  reportMatchedSourceCorrections,
} from '@svdt/tax-engine/report-provenance';
import {
  calculate,
  matchLedgerTransfers,
  canRecordSpam,
  currentTransferCorrection,
  isCurrentLedgerTransfer,
  IdentificationError,
  previewDisposal,
  reconcileBrokerStatement,
  type Override,
} from '@svdt/tax-engine';
import {
  ApiError,
  type Calculation,
  type EventRow,
  type ImportSummary,
  type ImportWarning,
  type OverrideRow,
} from './api-types';
import type { Backend } from './backend';
import { sampleStatementId, type Statement } from './broker-statements';
import { demoEvents } from './demo-data';

/**
 * Placeholder backend: the API's behaviour (upsert by id, append-only overrides, transfer
 * matching, engine) over an in-memory store. Data lives as long as the server process.
 * Replaced by the real API when SVDT_API_URL is set.
 */
interface Store {
  events: Map<string, EventRow>;
  retiredFeeOwners?: Map<string, string>;
  imports: (ImportSummary & {
    warnings?: ImportWarning[];
    conflictLocations?: ImportConflictLocation[];
    earlierEntries?: { source: Uint8Array; candidates: ReadonlyMap<number, readonly string[]> };
  })[];
  overrides: OverrideRow[];
}

const g = globalThis as {
  __svdtDemo?: Map<string, Store>;
  __svdtCsvSources?: WeakMap<EventRow, Uint8Array>;
};
const stores = (g.__svdtDemo ??= new Map());

function store(userId: string): Store {
  let s = stores.get(userId);
  if (!s) {
    s = { events: new Map(), imports: [], overrides: [] };
    seed(s);
    stores.set(userId, s);
  }
  return s;
}

function seed(s: Store): void {
  const importId = 'demo-import';
  for (const e of demoEvents) {
    const account = 'accountId' in e ? e.accountId : e.fromAccountId;
    s.events.set(e.id, {
      id: e.id,
      importId,
      accountName: account,
      occurredAt: new Date(e.timestamp).toISOString(),
      importerId: 'demo.sample.v1',
      filename: null,
      event: e,
    });
  }
  s.imports.push({
    id: importId,
    accountName: 'sample',
    filename: 'sample-data',
    importerId: 'demo.sample.v1',
    stats: { rows: demoEvents.length, imported: demoEvents.length, skipped: 0 },
    upserted: demoEvents.length,
    warningCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
}

// A file is shared by its accepted event rows and released when those rows are replaced.
const csvSources = (g.__svdtCsvSources ??= new WeakMap<EventRow, Uint8Array>());

function earlierSourceEvents(
  s: Store,
  account: string,
  importerId: string,
  importId: string,
  source: Uint8Array,
  ids: string[],
  match: 'execution' | 'source_row',
) {
  // Receipts are newest first. Use their order even when two uploads share a clock tick.
  const earlierImports = new Set<string>();
  if (match === 'execution') {
    const index = s.imports.findIndex((item) => item.id === importId);
    if (index < 0) return [];
    for (const receipt of s.imports.slice(index + 1)) earlierImports.add(receipt.id);
  }
  const matches = new Map<Uint8Array, boolean>();
  const earlier = [];
  const bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
  for (const id of ids) {
    const row = s.events.get(id);
    if (
      !row ||
      row.importId === importId ||
      row.accountName !== account ||
      row.importerId !== importerId
    )
      continue;
    if (match === 'execution') {
      if (earlierImports.has(row.importId)) earlier.push({ id, sourceRef: row.event.sourceRef });
      continue;
    }
    const original = csvSources.get(row);
    if (!original) continue;
    if (!matches.has(original)) matches.set(original, bytes.equals(original));
    if (matches.get(original)) earlier.push({ id: row.id, sourceRef: row.event.sourceRef });
  }
  return earlier;
}

const newId = (prefix: string) => `${prefix}-${randomUUID()}`;

const sampleCsv = [
  'kind,asset,quantity,date_sold,proceeds_usd,basis_usd,coverage,date_acquired,basis_reported',
  'sale,BTC,0.05,2025-06-01,5500,4700,covered,2025-01-10,yes',
  'sale,ETH,0.1,2025-12-18,200,,unknown,,',
].join('\n');
const sampleMeta = {
  id: sampleStatementId,
  accountName: 'bitflyer',
  taxYear: 2025,
  lineCount: 2,
  sha256: hash('sha256', sampleCsv),
  createdAt: '2026-01-01T00:00:00Z',
};
const sampleStatement: Statement = { ...sampleMeta, lines: parseBrokerStatement(sampleCsv, 2025) };

function warningReceipt(s: Store, importId: string) {
  const record = s.imports.find((item) => item.id === importId);
  if (!record) throw new ApiError(404, 'not_found', 'Import not found');
  if (!record.warnings && record.warningCount > 0)
    throw new ApiError(503, 'unavailable', 'Saved warning details are unavailable.');
  return record;
}

function calculationOverrides(s: Store): Override[] {
  return s.overrides.map((o) => ({
    id: o.id,
    eventId: o.eventId,
    createdAt: o.createdAt,
    author: o.author,
    ...(o.note ? { note: o.note } : {}),
    action: o.action,
  }));
}

export const demoBackend: Backend = {
  mode: 'demo',
  // Lambda can reuse the same in-memory demo ledger for unrelated visitors.
  get readOnly() {
    return isPublicDemo();
  },
  async previewSale(userId, proposal) {
    const s = store(userId);
    const pack = getRulePack(proposal.jurisdiction);
    const timeZone =
      pack.timeZoneFromUser && proposal.timeZone ? proposal.timeZone : pack.defaultTimeZone;
    const cutoff = Date.parse(proposal.asOf);
    const ledger = sortedEvents(s)
      .filter((row) => Date.parse(row.event.timestamp) <= cutoff)
      .map((row) => row.event);
    const overrides = calculationOverrides(s);
    const matched = matchLedgerTransfers(ledger, overrides, pack.reportingCurrency);
    return previewDisposal(
      {
        rulePack: pack,
        taxYear: localDate(proposal.asOf, timeZone).year,
        timeZone,
        events: matched.events,
        overrides,
        ...(proposal.specificIdentifications && {
          specificIdentifications: proposal.specificIdentifications,
        }),
        ...(proposal.methods && { methods: proposal.methods }),
      },
      proposal,
      matched.matches,
    );
  },
  async listSavedCalculations() {
    return { data: [], nextCursor: null };
  },
  async previewReport() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async explainFigure() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async explainTotal() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async savedSource() {
    throw new ApiError(404, 'not_found', 'No such saved source');
  },
  async compareSavedReports() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async downloadPreview() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async downloadSavedComparison() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async downloadSavedCalculation() {
    throw new ApiError(404, 'not_found', 'No such saved report');
  },
  async savePrices() {
    throw new ApiError(403, 'demo_prices', 'Connect the API to save price snapshots.');
  },
  async listPrices() {
    return { data: [], nextCursor: null };
  },
  async getPrices() {
    throw new ApiError(404, 'not_found', 'No such price snapshot');
  },
  async saveOpening() {
    throw new ApiError(403, 'demo_opening', 'Connect the API to save declarations.');
  },
  async listOpenings() {
    return { data: [], nextCursor: null };
  },
  async getOpening() {
    throw new ApiError(404, 'not_found', 'No such opening balance');
  },
  async importStatement() {
    throw new ApiError(403, 'demo_statement', 'Use the built-in sample in demo mode.');
  },
  async listStatements(_userId, account, year, cursor) {
    return {
      data:
        account === sampleMeta.accountName && year === sampleMeta.taxYear && !cursor
          ? [sampleMeta]
          : [],
      nextCursor: null,
    };
  },
  async getStatementSource(_userId, id) {
    if (id !== sampleStatementId) throw new ApiError(404, 'not_found', 'No such statement');
    return new Response(sampleCsv, { headers: { 'X-Content-SHA256': sampleMeta.sha256 } });
  },
  async getStatement(_userId, id) {
    if (id !== sampleStatementId) throw new ApiError(404, 'not_found', 'No such statement');
    return sampleStatement;
  },

  async importCsv(userId, { account, filename, importerId, content }) {
    if (demoBackend.readOnly)
      throw new ApiError(403, 'read_only_demo', 'Shared demo is read-only.');
    const s = store(userId);
    const { text, encoding } = decodeText(content);
    let parsed;
    try {
      parsed = parseCsv(text, { accountId: account, ...(importerId ? { importerId } : {}) });
    } catch (e) {
      if (e instanceof CsvInputError) throw new ApiError(422, e.code, e.message, e.line, e.column);
      if (e instanceof AmbiguousFormatError)
        throw new ApiError(
          422,
          'ambiguous_format',
          e.message,
          undefined,
          undefined,
          e.matchingImporterIds,
        );
      if (e instanceof UnknownFormatError) throw new ApiError(422, 'unknown_format', e.message);
      throw e;
    }
    const importId = newId('imp');
    const source = Uint8Array.from(content);
    let upserted = 0;
    const { accepted, seen, conflicts, conflictLocations, skippedWithdrawalPairs } =
      planImportWrites(parsed.events, parsed.pairedWithdrawals, (id) => {
        const owner = s.events.get(id)?.accountName ?? s.retiredFeeOwners?.get(id);
        return owner !== undefined && owner !== account;
      });
    for (const e of accepted) {
      const row: EventRow = {
        id: e.id,
        importId,
        accountName: account,
        occurredAt: new Date(e.timestamp).toISOString(),
        importerId: parsed.importer.id,
        filename,
        event: e,
      };
      s.retiredFeeOwners?.delete(e.id);
      s.events.set(e.id, row);
      csvSources.set(row, source);
      upserted++;
    }
    let supersededWithdrawalFees = 0;
    const conflicted = new Set(conflicts);
    const verifiedSources = new Map<Uint8Array, Map<string, string>>();
    for (const { id, generatesFeeEvent } of parsed.canonicalSourceRows ?? []) {
      const feeId = id + ':fee';
      if (generatesFeeEvent || conflicted.has(id) || seen.has(feeId)) continue;
      const fee = s.events.get(feeId);
      if (
        fee?.event.kind !== 'fee' ||
        fee.accountName !== account ||
        fee.importerId !== parsed.importer.id
      )
        continue;
      const bytes = csvSources.get(fee);
      if (!bytes || !fee.event.sourceRef) continue;
      let verified = verifiedSources.get(bytes);
      if (!verified) {
        verified = generatedWithdrawalFees(bytes, account);
        verifiedSources.set(bytes, verified);
      }
      if (verified.get(fee.event.sourceRef) !== feeId) continue;
      (s.retiredFeeOwners ??= new Map()).set(feeId, account);
      s.events.delete(feeId);
      supersededWithdrawalFees++;
    }
    s.imports.unshift({
      id: importId,
      sha256: hash('sha256', source),
      accountName: account,
      filename,
      importerId: parsed.importer.id,
      stats: parsed.stats,
      upserted,
      ...(conflictLocations.length && { conflictLocations, hasConflictReport: true as const }),
      writeDetails: {
        conflictCount: conflicts.length,
        skippedWithdrawalPairs,
        supersededWithdrawalFees,
      },
      warningCount: parsed.warnings.length,
      warnings: parsed.warnings,
      ...(parsed.priorEventIdsByLine?.size && {
        earlierEntries: { source, candidates: parsed.priorEventIdsByLine },
      }),
      createdAt: new Date().toISOString(),
    });
    const warnings = await linkEarlierImportEntries(parsed, (ids, match) =>
      earlierSourceEvents(s, account, parsed.importer.id, importId, source, ids, match),
    );
    return {
      importId,
      importer: {
        id: parsed.importer.id,
        name: parsed.importer.name,
        status: parsed.importer.format.status,
      },
      encoding,
      stats: parsed.stats,
      warnings,
      upserted,
      skippedWithdrawalPairs,
      supersededWithdrawalFees,
      ...(conflictLocations.length && { hasConflictReport: true as const }),
      conflicts,
    };
  },

  async getLedgerSummary(userId) {
    const { events } = store(userId);
    const accounts = new Set<string>();
    for (const row of events.values()) accounts.add(row.accountName);
    return { eventCount: events.size, sourceAccountCount: accounts.size };
  },

  async exportImportConflicts(userId, importId) {
    const record = store(userId).imports.find((row) => row.id === importId);
    if (
      !record?.conflictLocations?.length ||
      record.conflictLocations.length !== record.writeDetails?.conflictCount
    )
      throw new ApiError(404, 'not_found', 'No recorded conflict report');
    return new Response(importConflictCsv(record.conflictLocations), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8' },
    });
  },

  async exportImportWarnings(userId, importId, code, line) {
    const record = warningReceipt(store(userId), importId);
    return new Response(savedWarningCsv(record.warnings ?? [], code, line), {
      headers: { 'Content-Type': 'text/csv; charset=utf-8' },
    });
  },

  async getImportWarnings(userId, importId, offset, limit, code, line) {
    const s = store(userId);
    const record = warningReceipt(s, importId);
    const all = record.warnings ?? [];
    const counts = new Map<string, number>();
    for (const warning of all) counts.set(warning.code, (counts.get(warning.code) ?? 0) + 1);
    const warnings = all
      .filter(
        (warning) =>
          (!code || warning.code === code) && (line === undefined || warning.line === line),
      )
      .sort(compareWarningLines);
    const rows = warnings.slice(offset, offset + limit);
    const review = record.earlierEntries;
    const data = review
      ? await linkEarlierImportEntries(
          {
            importer: { id: record.importerId },
            warnings: rows,
            priorEventIdsByLine: review.candidates,
          },
          (ids, match) =>
            earlierSourceEvents(
              s,
              record.accountName,
              record.importerId,
              importId,
              review.source,
              ids,
              match,
            ),
        )
      : rows;
    return {
      ...(code ? { code } : {}),
      ...(line !== undefined && { line }),
      accountName: record.accountName,
      filename: record.filename,
      total: warnings.length,
      countsByCode: Object.fromEntries(counts),
      data,
    };
  },

  async listImports(userId, includeChecksums = false) {
    return store(userId).imports.map(
      ({
        warnings: _warnings,
        conflictLocations: _locations,
        earlierEntries: _earlierEntries,
        sha256,
        ...summary
      }) => ({
        ...summary,
        ...(includeChecksums && sha256 && { sha256 }),
      }),
    );
  },

  async listEvents(
    userId,
    {
      limit,
      cursor,
      eventId,
      includeSourceRows,
      importId,
      account,
      wallet,
      asset,
      kind,
      fromYear,
      throughYear,
      timeZone,
      includeTotal,
    },
  ) {
    if (!validLedgerPeriod({ fromYear, throughYear, timeZone }))
      throw new Error('Invalid ledger cutoff');
    const s = store(userId);
    const match = eventId ? s.events.get(eventId) : undefined;
    const filters = {
      ...(importId && { importId }),
      ...(account && { account }),
      ...(wallet && { wallet }),
      ...(asset && { asset }),
      ...(fromYear && { fromYear }),
      ...(throughYear && timeZone && { throughYear, timeZone }),
      ...(kind && { kind }),
    };
    const accepts = (row: EventRow) => matchesLedgerFilters(row, filters);
    if (match && accepts(match)) {
      if (!includeSourceRows)
        return { ...(includeTotal && { total: 1 }), data: [match], nextCursor: null };
      const file = csvSources.get(match);
      return {
        ...(includeTotal && { total: 1 }),
        data: [
          {
            ...match,
            sourceRows: file ? readSourceRows(file, match.importerId, match.event.sourceRef) : null,
          },
        ],
        nextCursor: null,
      };
    }
    const rows = eventId ? [] : sortedEvents(s).filter(accepts);
    const remaining = cursor ? eventsAfterCursor(rows, cursor) : rows;
    const data = remaining.slice(0, limit);
    const last = data.at(-1);
    const next = remaining.length > limit && last ? `${last.occurredAt}/${last.id}` : null;
    return { data, nextCursor: next, ...(includeTotal && { total: rows.length }) };
  },

  async exportLedger(userId, format, filters) {
    if (filters && !validLedgerPeriod(filters)) throw new Error('Invalid ledger cutoff');
    const s = store(userId);
    const events = sortedEvents(s);
    if (filters) {
      const rows = events.filter((row) => matchesLedgerFilters(row, filters));
      return new Response(
        format === 'csv' ? writeLedgerCsv(rows) : writeLedgerSelection(rows, filters),
      );
    }
    const body =
      format === 'csv'
        ? writeLedgerCsv(events)
        : JSON.stringify({
            format: ledgerExportFormat,
            events: ledgerExportEvents(events),
            imports: (await demoBackend.listImports(userId)).map(
              ({
                upserted: _upserted,
                writeDetails: _writeDetails,
                hasConflictReport: _hasConflictReport,
                sha256: _sha256,
                ...archiveReceipt
              }) => archiveReceipt,
            ),
            overrides: s.overrides,
          });
    return new Response(body);
  },

  async listOverrides(userId) {
    return store(userId).overrides;
  },

  async addOverride(userId, { eventId, action, note, match }) {
    if (demoBackend.readOnly)
      throw new ApiError(403, 'read_only_demo', 'Shared demo is read-only.');
    const s = store(userId);
    if (
      action.type === 'mark_spam' &&
      !canRecordSpam(
        sortedEvents(s).map((r) => r.event),
        calculationOverrides(s),
        eventId,
        action,
      )
    ) {
      throw new ApiError(422, 'spam_conflict', 'Review the current deposit.');
    }
    // Keep validation and append synchronous so another demo request cannot intervene.
    if (
      match &&
      !currentTransferCorrection(
        sortedEvents(s).map((r) => r.event),
        calculationOverrides(s),
        match,
        eventId,
        action,
        (data) => hash('sha256', canonicalJson(data)),
      )
    )
      throw new ApiError(
        409,
        'match_changed',
        'Review the current pair before correcting this event.',
      );
    const exists =
      action.type !== 'revoke' && action.type !== 'mark_spam' && eventId.startsWith('transfer:')
        ? isCurrentLedgerTransfer(
            Array.from(s.events.values(), (row) => row.event),
            calculationOverrides(s),
            eventId,
            action.currency,
          )
        : targetExists(s, eventId);
    if (!exists) {
      throw new ApiError(422, 'unknown_event', `No event "${eventId}"`);
    }
    const row: OverrideRow = {
      id: newId('ov'),
      eventId,
      author: 'demo',
      note: note ?? null,
      action,
      createdAt: new Date().toISOString(),
    };
    s.overrides.push(row);
    return row;
  },

  async calculate(userId, req) {
    if (req.archiveReportId)
      throw new ApiError(403, 'demo_archive', 'Connect the API to archive a report.');
    const s = store(userId);
    const ledger = sortedEvents(s).map((r) => r.event);
    const overrides = calculationOverrides(s);
    const rulePack = getRulePack(req.jurisdiction);
    const matched = matchLedgerTransfers(ledger, overrides, rulePack.reportingCurrency);
    try {
      const result = calculate({
        rulePack,
        matchedSources: matched.matchedSources,
        taxYear: req.taxYear,
        events: matched.events,
        overrides,
        ...(req.specificIdentifications
          ? { specificIdentifications: req.specificIdentifications }
          : {}),
        ...(req.methods?.default ? { methods: { default: req.methods.default } } : {}),
        ...(req.timeZone ? { timeZone: req.timeZone } : {}),
      });
      const selected = req.brokerStatementId
        ? await demoBackend.getStatement(userId, req.brokerStatementId)
        : null;
      if (selected && (req.jurisdiction !== 'us' || selected.taxYear !== req.taxYear))
        throw new ApiError(422, 'statement_scope', 'Statement requires the matching US tax year.');
      const reconciliation = selected && {
        statementId: selected.id,
        statementSha256: selected.sha256,
        ...reconcileBrokerStatement(result, selected.accountName, selected.lines),
      };
      const { serialized, provenance } = fingerprintReport(
        {
          ...result,
          transferMatches: reportTransferMatches(matched.matches, result),
          ...reportMatchedSourceCorrections(result, matched.matches),
          ...reportCorrectionHistory(overrides, matched.events, result, ledger),
          ...(reconciliation && { reconciliation }),
        },
        {
          ledger,
          overrides,
          prices: [],
          openingPositions: [],
          settings: {
            engineVersion: result.engineVersion,
            rulePack: result.rulePack,
            taxYear: result.taxYear,
            timeZone: result.timeZone,
            methods: req.methods ?? {},
            ...(result.specificIdentifications
              ? { specificIdentifications: result.specificIdentifications }
              : {}),
            reportingCurrency: result.reportingCurrency,
          },
          brokerEvidence: {
            selected: selected ? { id: selected.id, sha256: selected.sha256 } : null,
            snapshots: [],
            review: null,
          },
        },
        (text) => hash('sha256', text),
      );
      return { ...(JSON.parse(serialized) as Calculation), provenance };
    } catch (e) {
      if (e instanceof IdentificationError)
        throw new ApiError(422, 'invalid_lot_identification', e.message);
      if (e instanceof Error && e.name === 'UnsupportedTaxYearError') {
        throw new ApiError(422, 'unsupported_tax_year', e.message);
      }
      throw e;
    }
  },
};

/** A stored event, or a transfer matched from two of them (same rule as the API). */
function targetExists(s: Store, eventId: string): boolean {
  if (!eventId.startsWith('transfer:')) return s.events.has(eventId);
  const rest = eventId.slice('transfer:'.length);
  for (let i = rest.indexOf('>'); i > 0; i = rest.indexOf('>', i + 1)) {
    if (s.events.has(rest.slice(0, i)) && s.events.has(rest.slice(i + 1))) return true;
  }
  return false;
}

type EventPosition = Pick<EventRow, 'occurredAt' | 'id'>;

function compareEventPositions(a: EventPosition, b: EventPosition): number {
  return a.occurredAt.localeCompare(b.occurredAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function eventsAfterCursor(rows: EventRow[], cursor: string): EventRow[] {
  // Links from older demo versions used a numeric offset.
  if (/^\d+$/.test(cursor)) return rows.slice(Number(cursor));
  const separator = cursor.indexOf('/');
  const occurredAt = cursor.slice(0, separator);
  const timestamp = Date.parse(occurredAt);
  if (
    separator < 0 ||
    separator === cursor.length - 1 ||
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !== occurredAt
  ) {
    throw new ApiError(400, 'invalid_request', 'Bad cursor');
  }
  const boundary = { occurredAt, id: cursor.slice(separator + 1) };
  const start = rows.findIndex((row) => compareEventPositions(row, boundary) > 0);
  return start < 0 ? [] : rows.slice(start);
}

function sortedEvents(s: Store): EventRow[] {
  return [...s.events.values()].sort(compareEventPositions);
}
