import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { compareLedgerExports } from '../src/ledger-comparison';

const timestamp = '2026-01-01T00:00:00Z';
const source = { accountName: 'sample', importerId: 'demo.sample.v1' };
function ledger() {
  return {
    format: 'svdt-ledger-v1',
    events: ['private-1', 'private-2'].map((id) => ({
      ...source,
      id,
      accountName: 'wallet',
      importId: 'demo-import',
      occurredAt: timestamp,
      event: {
        id,
        timestamp,
        kind: 'fee',
        accountId: 'wallet',
        fee: { asset: 'BTC', quantity: '0.000000000000000001' },
      },
    })),
    imports: [
      {
        ...source,
        id: 'demo-import',
        filename: 'personal.csv',
        stats: { rows: 2, imported: 2, skipped: 0 },
        warningCount: 0,
        createdAt: timestamp,
      },
    ],
    overrides: ['first', 'second'].map((id) => ({
      id,
      eventId: 'private-1',
      note: 'private reason',
      author: 'me',
      createdAt: timestamp,
      action: { type: 'set_unit_price', asset: 'BTC', unitPrice: '100.00' },
    })),
  };
}

it('ignores object key order and joins by import ID even for a multi-wallet source', () => {
  const after = ledger();
  after.events[0]!.event.fee = { quantity: '0.000000000000000001', asset: 'BTC' };
  expect(compareLedgerExports(ledger(), after)).toMatchObject({
    match: true,
    events: { before: 2, after: 2 },
    brokenEventLinks: { before: 0, after: 0 },
  });
});

it('finds changes to each collection without returning private fields', () => {
  const after = ledger();
  after.events[1]!.event.fee.quantity = '0.000000000000000002';
  after.imports[0]!.filename = 'changed.csv';
  after.overrides[0]!.note = 'revised reason';
  const result = compareLedgerExports(ledger(), after);
  expect(result).toMatchObject({
    match: false,
    events: { changed: 1 },
    imports: { changed: 1 },
    overrides: { changed: 1 },
  });
  expect(JSON.stringify(result)).not.toMatch(/private|reason|csv|BTC|000001|000002/);
});

it('detects missing and added IDs at equal totals without treating a shift as a reorder', () => {
  const after = ledger();
  const first = after.events.shift()!;
  first.id = first.event.id = 'added';
  after.events.push(first);
  expect(compareLedgerExports(ledger(), after)).toMatchObject({
    match: false,
    events: { missing: 1, added: 1, changed: 0, reordered: false },
  });
});

it.each(['events', 'overrides'] as const)('detects a change in %s order alone', (key) => {
  const after = ledger();
  after[key].reverse();
  expect(compareLedgerExports(ledger(), after)).toMatchObject({
    match: false,
    [key]: { reordered: true, changed: 0, missing: 0, added: 0 },
  });
});

it('reports missing receipts and inconsistent event IDs even in two identical copies', () => {
  const invalid = ledger();
  invalid.events[0]!.event.id = 'other';
  invalid.events[1]!.importId = 'missing';
  expect(compareLedgerExports(invalid, invalid)).toMatchObject({
    match: false,
    brokenEventLinks: { before: 2, after: 2 },
  });
});

it.each(['events', 'imports', 'overrides'] as const)('rejects duplicate %s IDs', (key) => {
  const invalid = ledger();
  const rows: { id: string }[] = invalid[key];
  rows.push(rows[0]!);
  expect(() => compareLedgerExports(ledger(), invalid)).toThrow(/After.*duplicate/);
});

it('rejects empty baselines, selections and unrecognized fields, and counts an empty destination', () => {
  const empty = { format: ledger().format, events: [], imports: [], overrides: [] };
  expect(() => compareLedgerExports(empty, empty)).toThrow(/at least one/);
  expect(compareLedgerExports(ledger(), empty)).toMatchObject({
    match: false,
    events: { missing: 2 },
  });
  for (const invalid of [
    { ...ledger(), format: 'svdt-transaction-selection-v1' },
    { ...ledger(), extra: true },
    { ...ledger(), imports: [{ ...ledger().imports[0], extra: true }] },
  ])
    expect(() => compareLedgerExports(invalid, ledger())).toThrow(/Before.*full/);
});

it('reports exit status, rejects aliases and keeps malformed input and paths private', () => {
  const dir = mkdtempSync(join(tmpdir(), 'private-ledger-'));
  try {
    const before = join(dir, 'private-before.json');
    const after = join(dir, 'private-after.json');
    const alias = join(dir, 'private-alias.json');
    const cli = fileURLToPath(new URL('../src/report-cli.ts', import.meta.url));
    const run = (file: string) =>
      spawnSync(process.execPath, ['--import', 'tsx', cli, 'compare-ledgers', before, file], {
        encoding: 'utf8',
      });
    writeFileSync(before, JSON.stringify(ledger()));
    linkSync(before, alias);
    expect(run(alias)).toMatchObject({
      status: 1,
      stdout: '',
      stderr: expect.stringMatching(/distinct/),
    });
    writeFileSync(after, JSON.stringify(ledger(), null, 2));
    const same = run(after);
    expect(same.status, same.stderr).toBe(0);
    expect(JSON.parse(same.stdout).match).toBe(true);
    writeFileSync(after, JSON.stringify({ ...ledger(), imports: [] }));
    const diff = run(after);
    expect(diff.status).toBe(2);
    expect(JSON.parse(diff.stdout).imports.missing).toBe(1);
    for (const invalid of ['{"private":invalid}', Buffer.from([0xff])]) {
      writeFileSync(after, invalid);
      const error = run(after);
      expect(error).toMatchObject({ status: 1, stdout: '' });
      expect(error.stderr).toMatch(/^After must be a readable UTF-8 JSON file\.\s*$/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
