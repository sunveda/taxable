import { createHash, hash, randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { KrakenClient } from './client';

const keyInfo = z.object({
  permissions: z.array(z.string()),
  query_from: z.string(),
  query_to: z.string(),
});
const readPermissions = new Set([
  'query-ledger',
  'query-funds',
  'query-open-trades',
  'query-closed-trades',
]);
const ledgerPage = z.object({
  ledger: z.record(
    z.string().min(1),
    z.object({
      refid: z.string(),
      time: z.number().nonnegative(),
      type: z.string().min(1),
      subtype: z.string(),
      aclass: z.literal('currency'),
      asset: z.string().min(1),
      amount: z.string(),
      fee: z.string(),
      balance: z.string(),
    }),
  ),
  count: z.null(),
  cursor: z.object({ next: z.string().min(1) }).nullish(),
});
const csvRow = (fields: string[]) =>
  fields.map((value) => '"' + value.replaceAll('"', '""') + '"').join(',');

/** Publish a consistent full-history CSV only after every requested page has been validated. */
export async function syncKraken(dir: string, key: string, request: KrakenClient, full = false) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'archive.sqlite'));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS pages (sha256 TEXT PRIMARY KEY, original BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger (id TEXT PRIMARY KEY, time REAL NOT NULL, csv TEXT NOT NULL, page_sha TEXT NOT NULL);
      CREATE TEMP TABLE seen (id TEXT PRIMARY KEY);
      BEGIN IMMEDIATE;`);
    const fingerprint = hash('sha256', key);
    const owner = db.prepare('SELECT fingerprint FROM account WHERE id=1').get();
    if (owner && owner.fingerprint !== fingerprint)
      throw new Error(
        'This archive belongs to a different Kraken key. Choose a separate directory.',
      );
    const info = keyInfo.parse((await request('GetApiKeyInfo')).result);
    if (
      !info.permissions.includes('query-ledger') ||
      info.permissions.some((p) => !readPermissions.has(p))
    ) {
      throw new Error(
        'Use a read-only key with query-ledger permission. Write and unrecognized permissions are rejected.',
      );
    }
    if (info.query_from !== '0' || info.query_to !== '0')
      throw new Error(
        'The key restricts history by date. Use a read-only key with unrestricted history.',
      );
    db.prepare('INSERT OR IGNORE INTO account VALUES (1,?)').run(fingerprint);
    const latest = db.prepare('SELECT MAX(time) AS latest FROM ledger').get()?.latest;
    // Revisit recent entries so late postings and updated rows can be picked up on refresh.
    const start =
      !full && typeof latest === 'number' ? Math.max(0, Math.floor(latest) - 3 * 86400) : 0;
    const end = Math.floor(Date.now() / 1000);
    if (typeof latest === 'number' && end < latest)
      throw new Error('Local clock is behind the archived ledger.');
    if (full) db.exec('DELETE FROM ledger');
    else db.prepare('DELETE FROM ledger WHERE time > ? AND time <= ?').run(start, end);
    const savePage = db.prepare('INSERT OR IGNORE INTO pages VALUES (?,?)');
    const saveRow = db.prepare('INSERT OR REPLACE INTO ledger VALUES (?,?,?,?)');
    const markSeen = db.prepare('INSERT OR IGNORE INTO seen VALUES (?)');
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const { raw, result } = await request('Ledgers', {
        with_cursor: true,
        aclass: 'currency',
        ...(start ? { start } : {}),
        end,
        ...(cursor ? { cursor } : {}),
      });
      const page = ledgerPage.parse(result);
      const pageSha = hash('sha256', raw);
      savePage.run(pageSha, raw);
      for (const [id, row] of Object.entries(page.ledger)) {
        if (!markSeen.run(id).changes)
          throw new Error('Kraken repeated a ledger entry during pagination.');
        if (row.time > end || (start && row.time <= start))
          throw new Error('Kraken returned an entry outside the requested interval.');
        const time = new Date(row.time * 1000).toISOString();
        saveRow.run(
          id,
          row.time,
          csvRow([
            id,
            row.refid,
            time,
            row.type,
            row.subtype,
            row.aclass,
            row.asset,
            row.amount,
            row.fee,
            row.balance,
          ]),
          pageSha,
        );
      }
      pages++;
      cursor = page.cursor?.next;
      if (cursor && cursors.has(cursor)) throw new Error('Kraken repeated a ledger cursor.');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { pages, ...exportCsv(dir, db, () => db.exec('COMMIT')) };
  } finally {
    db.close(); // SQLite rolls back an incomplete refresh, including its raw pages.
  }
}

function exportCsv(dir: string, db: DatabaseSync, beforePublish?: () => void) {
  const temporary = join(dir, `.export-${randomUUID()}`);
  const digest = createHash('sha256');
  let rows = 0;
  const fd = openSync(temporary, 'wx', 0o600);
  const write = (line: string) => {
    writeFileSync(fd, line);
    digest.update(line);
  };
  try {
    try {
      write('txid,refid,time,type,subtype,aclass,asset,amount,fee,balance\n');
      for (const row of db.prepare('SELECT csv FROM ledger ORDER BY time, id').iterate()) {
        write(String(row.csv) + '\n');
        rows++;
      }
    } finally {
      closeSync(fd);
    }
    const path = join(dir, `kraken-${digest.digest('hex')}.csv`);
    beforePublish?.();
    renameSync(temporary, path);
    return { rows, path };
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function exportKrakenArchive(dir: string) {
  const db = new DatabaseSync(join(dir, 'archive.sqlite'), { readOnly: true });
  try {
    if (!db.prepare('SELECT id FROM account WHERE id=1').get())
      throw new Error('No completed sync in this archive.');
    return exportCsv(dir, db);
  } finally {
    db.close();
  }
}
