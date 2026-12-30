import { dec, selectedBrokerSources } from '@svdt/domain';
import { draftBoxTotals, statementBoxTotals } from '@svdt/importers/worksheet-schedules';
import type { Calculation } from '../../../../../lib/api-types';
import { statementIdPattern } from '../../../../../lib/broker-statements';

// 2025 Form 8949, line 2 on each page. These are worksheet references only.
// Never assign boxes from a ledger part or combine a proposal with a draft.
export const scheduleLine = { G: '1b', H: '2', I: '3', J: '8b', K: '9', L: '10' } as const;

export function hasSchedule(report: Calculation) {
  return (
    report.taxYear === 2025 &&
    report.rulePack?.id === 'us' &&
    report.reportingCurrency === 'USD' &&
    report.summary?.model === 'us_capital_gains' &&
    (!!report.unreportedSalesWorksheet ||
      report.reconciliation?.form8949Worksheet?.status === 'available')
  );
}

function validAmounts(c: {
  proceeds: string;
  costBasis: string;
  adjustment: string | null;
  gain: string;
}) {
  const amounts = [c.proceeds, c.costBasis, c.gain, c.adjustment ?? '0'];
  return (
    amounts.every((v) => typeof v === 'string' && /^-?\d{1,55}(?:\.\d{1,2})?$/.test(v)) &&
    dec(c.proceeds)
      .minus(c.costBasis)
      .plus(c.adjustment ?? '0')
      .eq(c.gain)
  );
}

export function scheduleReview(report: Calculation) {
  if (!hasSchedule(report) || !Array.isArray(report.disposals) || !Array.isArray(report.issues))
    return null;
  const { reconciliation: broker, unreportedSalesWorksheet: account } = report;
  const sources = selectedBrokerSources(report);
  if (
    !sources ||
    Array.from(sources).some(
      ([id, source]) => typeof id !== 'string' || !statementIdPattern.test(id) || source.conflict,
    )
  )
    return null;
  const disposals = new Map(report.disposals.map((d) => [d?.id, d]));
  if (
    disposals.size !== report.disposals.length ||
    report.disposals.some((d) => !d || typeof d.id !== 'string' || !d.id)
  )
    return null;

  const assigned = new Set<string>();
  const worksheet = broker?.form8949Worksheet;
  if (broker) {
    if (
      worksheet?.status !== 'available' ||
      !Array.isArray(worksheet.entries) ||
      !Array.isArray(broker.lines) ||
      !broker.lines.length ||
      worksheet.entries.length !== broker.lines.length ||
      typeof broker.accountName !== 'string' ||
      !broker.accountName.trim()
    )
      return null;
    const rows = new Map(broker.lines.map((row) => [row?.sourceLine, row]));
    for (const entry of worksheet.entries) {
      const row = rows.get(entry?.sourceLine);
      if (
        !row ||
        !Number.isSafeInteger(row.sourceLine) ||
        row.sourceLine < 1 ||
        !rows.delete(row.sourceLine) ||
        !Array.isArray(row.disposalIds)
      )
        return null;
      if (entry.status === 'needs_review') continue;
      const c = entry.columns;
      if (!c || !validAmounts(c) || !row.disposalIds.length) return null;
      const term = c.box === 'G' || c.box === 'H' ? 'short' : 'long';
      for (const id of row.disposalIds) {
        const sale = disposals.get(id);
        if (
          !sale ||
          assigned.has(id) ||
          sale.accountId !== broker.accountName ||
          sale.term !== term
        )
          return null;
        assigned.add(id);
      }
    }
  }
  if (account) {
    if (
      typeof account.accountName !== 'string' ||
      !account.accountName.trim() ||
      !Array.isArray(account.entries) ||
      (broker?.accountName === account.accountName &&
        !account.statementIds.includes(broker.statementId))
    )
      return null;
    const remaining = new Set(
      report.disposals.filter((d) => d.accountId === account.accountName).map((d) => d.id),
    );
    for (const entry of account.entries) {
      if (!entry || !remaining.delete(entry.disposalId)) return null;
      if (entry.status === 'reported') continue;
      if (assigned.has(entry.disposalId)) return null;
      if (entry.status === 'needs_review' || entry.status === 'awaiting_confirmation') continue;
      const c = entry.columns;
      if (
        entry.status !== 'draft' ||
        !c ||
        c.adjustment !== null ||
        c.adjustmentCode !== null ||
        !validAmounts(c) ||
        disposals.get(entry.disposalId)?.term !== (c.box === 'I' ? 'short' : 'long')
      )
        return null;
    }
    if (remaining.size) return null;
  }

  const statement = statementBoxTotals(worksheet);
  const confirmed = account ? draftBoxTotals(account.entries) : [];
  if (!statement || !confirmed) return null;
  return {
    drafts: statement
      .filter((row) => row.status === 'draft')
      .map((row) => ({ ...row, key: 'draft-' + row.box })),
    proposals: statement
      .filter((row) => row.status === 'verify_basis_correction')
      .map((row) => ({ ...row, key: 'correction-' + row.box })),
    confirmed: confirmed.map((row) => ({ ...row, key: 'confirmed-' + row.box, adjustment: null })),
    unresolved: worksheet?.entries.filter((row) => row.status === 'needs_review').length ?? 0,
    excluded: account?.entries.filter((row) => row.status !== 'draft').length ?? 0,
  };
}
