import { expect, it } from 'vitest';
import { matchImportHistory } from './import-history';
import type { ImportSummary } from './api-types';

const receipt: ImportSummary = {
  id: 'receipt-001',
  accountName: 'private-account',
  filename: 'ＡＢＣ［１］.ＣＳＶ',
  importerId: 'sample.trade.v1',
  stats: { rows: 2, imported: 1, skipped: 1 },
  upserted: 0,
  warningCount: 1,
  createdAt: '2026-10-01T00:00:00Z',
};
const rows = [
  { receipt, displayDate: 'today' },
  { receipt: { ...receipt, id: 'receipt-002', filename: null }, displayDate: 'yesterday' },
];
const all = { account: '', search: '', warningsOnly: false, noWritesOnly: false };

it('matches each receipt field independently as literal text in either width', () => {
  const find = (search: string) => matchImportHistory(rows, { ...all, search }).filtered;
  expect(find('  Abc[1].csv　')).toEqual([rows[0]]);
  expect(find('ＲＥＣＥＩＰＴ-002')).toEqual([rows[1]]);
  expect(find('TRADE.V')).toEqual(rows);
  for (const term of ['.*', 'null', 'private-account', 'today', 'csvreceipt', '001sample'])
    expect(find(term)).toEqual([]);
});

it('combines account, warnings and recorded zero writes without losing order across pages', () => {
  const matches = Array.from({ length: 55 }, (_, i) => ({
    receipt: { ...receipt, id: 'item-' + (100 - i) },
  }));
  const older = { ...receipt, id: 'item-old' };
  delete older.upserted;
  const result = matchImportHistory(
    [
      ...matches,
      { receipt: older },
      { receipt: { ...receipt, id: 'item-other', accountName: 'PRIVATE-account' } },
      { receipt: { ...receipt, id: 'item-saved', upserted: 1 } },
      { receipt: { ...receipt, id: 'item-clean', warningCount: 0 } },
      { receipt },
    ],
    { account: receipt.accountName, search: 'item-', warningsOnly: true, noWritesOnly: true },
  );
  expect(result.filtered).toEqual(matches);
  expect(result.filters).toEqual({
    accountName: receipt.accountName,
    warningsOnly: true,
    noWritesOnly: true,
    searchApplied: true,
  });
});

it('keeps blank-search exports compatible and excludes unmatched private input', () => {
  expect(matchImportHistory(rows, { ...all, search: '　 ' })).toEqual({
    filtered: rows,
    filters: { accountName: null, warningsOnly: false },
  });
  expect(matchImportHistory(rows, { ...all, search: 'private paste' })).toEqual({
    filtered: [],
    filters: { accountName: null, warningsOnly: false, searchApplied: true },
  });
});

it('finds recorded conflicts even with saved writes, without counting warnings or older receipts', () => {
  const details = { conflictCount: 2, skippedWithdrawalPairs: 1, supersededWithdrawalFees: 0 };
  const partial = {
    receipt: { ...receipt, id: 'partial', upserted: 2, warningCount: 0, writeDetails: details },
  };
  const blocked = { receipt: { ...receipt, id: 'blocked', writeDetails: details } };
  const corrected = {
    receipt: {
      ...receipt,
      id: 'fixed',
      writeDetails: {
        conflictCount: 0,
        skippedWithdrawalPairs: 0,
        supersededWithdrawalFees: 1,
      },
    },
  };
  const history = [partial, ...rows, corrected, blocked];
  const selected = { ...all, conflictsOnly: true };
  expect(matchImportHistory(history, selected)).toEqual({
    filtered: [partial, blocked],
    filters: { accountName: null, warningsOnly: false, conflictsOnly: true },
  });
  expect(
    matchImportHistory(history, { ...selected, warningsOnly: true, noWritesOnly: true }).filtered,
  ).toEqual([blocked]);
  expect(matchImportHistory(history, { ...selected, search: 'partial' }).filtered).toEqual([
    partial,
  ]);
});

it('finds matching CSV uploads by digest across pages and accounts without leaking the digest', () => {
  const csvSha256 = 'ba'.repeat(32);
  const matched = Array.from({ length: 31 }, (_, i) => ({
    receipt: {
      ...receipt,
      id: String(i),
      filename: 'renamed.csv',
      accountName: i === 30 ? 'another' : 'original',
    },
    sha256: csvSha256,
  }));
  const history = [...rows, ...matched, { receipt, sha256: 'bb'.repeat(32) }];
  const result = matchImportHistory(history, { ...all, csvSha256 });
  expect(result.filtered).toEqual(matched);
  expect(result.filters).toEqual({
    accountName: null,
    warningsOnly: false,
    csvChecksumApplied: true,
  });
  expect(
    matchImportHistory(history, {
      ...all,
      csvSha256,
      account: 'another',
      search: 'RENAMED',
      warningsOnly: true,
      noWritesOnly: true,
    }).filtered,
  ).toEqual(matched.slice(30));
  expect(matchImportHistory(history, { ...all, csvSha256, conflictsOnly: true }).filtered).toEqual(
    [],
  );
  expect(matchImportHistory(history, { ...all, csvSha256: csvSha256.slice(1) }).filtered).toEqual(
    [],
  );
  expect(matchImportHistory(history, all).filtered).toEqual(history);
});
