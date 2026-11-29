import type { LedgerEvent } from '@svdt/domain';
import { z } from 'zod';
import { parseCsvRecords, toTable } from '../csv';
import type { CsvImporter, ImportWarning } from '../types';

export const bitcoinImporterId = 'bitcoin.esplora.address.v1';
export const bitcoinSnapshotLimit = 4 * 1024 * 1024;
const columns = ['bitcoin_mainnet_address', 'esplora_resource', 'esplora_response'];
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const integer = z.number().int().nonnegative();
const statsSchema = z.object({
  tx_count: integer,
  funded_txo_count: integer,
  funded_txo_sum: integer,
  spent_txo_count: integer,
  spent_txo_sum: integer,
});
const addressInfo = z.object({ address: z.string(), chain_stats: statsSchema });
const output = z.object({ scriptpubkey_address: z.string().optional(), value: integer });
const input = z.discriminatedUnion('is_coinbase', [
  z.object({ is_coinbase: z.literal(true), prevout: z.null() }),
  z.object({ is_coinbase: z.literal(false), prevout: output }),
]);
const pageSchema = z
  .array(
    z.object({
      txid: hash,
      vin: z.array(input).min(1),
      vout: z.array(output).min(1),
      fee: integer,
      status: z.object({
        confirmed: z.literal(true),
        block_hash: hash,
        block_height: integer,
        block_time: integer.max(253402300799),
      }),
    }),
  )
  .max(25);

export class BitcoinSnapshotError extends Error {}
export class BitcoinAddressMismatchError extends BitcoinSnapshotError {}
function requireSnapshot(condition: unknown, message: string): asserts condition {
  if (!condition) throw new BitcoinSnapshotError(message);
}

export function bitcoinAddress(raw: string) {
  const address = raw.trim();
  if (/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) return address;
  const lower = address.toLowerCase();
  if (
    (lower === address || address === address.toUpperCase()) &&
    /^bc1[ac-hj-np-z02-9]{11,87}$/.test(lower)
  )
    return lower;
  throw new BitcoinSnapshotError('Enter a public Bitcoin mainnet address.');
}

function utf8Length(text: string) {
  const { TextEncoder } = globalThis as {
    TextEncoder?: new () => { encode(text: string): Uint8Array };
  };
  requireSnapshot(TextEncoder, 'UTF-8 encoding is unavailable in this runtime.');
  return new TextEncoder().encode(text).byteLength;
}

function parse<T>(schema: z.ZodType<T>, raw: string): T {
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    throw new BitcoinSnapshotError('Invalid Esplora response in Bitcoin snapshot.');
  }
}

const firstPage = 'txs/chain';
const tip = 'blocks/tip/hash';
const asCsv = (fields: string[]) =>
  fields.map((f) => '"' + f.replaceAll('"', '""') + '"').join(',');

/** The caller supplies a read-only Esplora transport. All paths are relative to its mainnet API. */
export async function captureBitcoinAddress(raw: string, read: (path: string) => Promise<string>) {
  const address = bitcoinAddress(raw);
  const rows = [columns.join(',')];
  let length = rows[0]!.length;
  const readRow = async (resource: string, path: string) => {
    const body = await read(path);
    const row = asCsv([address, resource, body]);
    length += 1 + utf8Length(row);
    requireSnapshot(
      length <= bitcoinSnapshotLimit,
      'Bitcoin snapshot exceeds the 4 MiB import limit.',
    );
    rows.push(row);
    return body;
  };
  const start = (await readRow(tip, tip)).trim();
  requireSnapshot(hash.safeParse(start).success, 'Invalid Bitcoin chain tip.');
  const endpoint = 'address/' + address;
  const info = parse(addressInfo, await readRow('address', endpoint));
  requireSnapshot(info.address === address, 'Indexer returned another address.');
  let remaining = info.chain_stats.tx_count;
  let resource = firstPage;
  while (remaining > 0) {
    const page = parse(pageSchema, await readRow(resource, endpoint + '/' + resource));
    requireSnapshot(
      page.length === Math.min(remaining, 25),
      'Incomplete Bitcoin transaction history.',
    );
    remaining -= page.length;
    resource = firstPage + '/' + page[page.length - 1]!.txid;
  }
  const end = (await readRow(tip, tip)).trim();
  requireSnapshot(end === start, 'Bitcoin chain tip changed. Fetch the address again.');
  return rows.join('\n');
}

const amount = (sats: bigint) => ({
  asset: 'BTC',
  quantity:
    (sats / 100000000n).toString() +
    (sats % 100000000n
      ? '.' + (sats % 100000000n).toString().padStart(8, '0').replace(/0+$/, '')
      : ''),
});

type Transaction = z.infer<typeof pageSchema>[number];

export const bitcoinSnapshotCsv = {
  id: bitcoinImporterId,
  name: 'Bitcoin mainnet address (Esplora snapshot)',
  markets: ['us', 'jp'],
  requiredColumns: columns,
  format: {
    status: 'verified',
    sources: [
      'https://github.com/Blockstream/esplora/blob/d75380589f2a0cbd6bdaf32547287b85bfdfa87a/API.md',
    ],
    notes: 'Taxable snapshot format, checked against public mainnet transactions.',
  },
  parse(table, { accountId }, observe?: (tx: Transaction) => void) {
    const rows = table.rows;
    requireSnapshot(
      table.headerLine === 1 && table.header.length === columns.length && rows.length >= 3,
      'Incomplete Bitcoin snapshot.',
    );
    const address = bitcoinAddress(rows[0]?.cells.bitcoin_mainnet_address ?? '');
    const readRow = (index: number, resource: string) => {
      const cells = rows[index]?.cells;
      requireSnapshot(
        cells?.bitcoin_mainnet_address === address && cells.esplora_resource === resource,
        'Missing, reordered or unrelated Bitcoin snapshot row.',
      );
      return cells.esplora_response ?? '';
    };
    const start = readRow(0, tip);
    requireSnapshot(
      hash.safeParse(start).success && start === readRow(rows.length - 1, tip),
      'Bitcoin snapshot must begin and end at the same chain tip.',
    );
    const info = parse(addressInfo, readRow(1, 'address'));
    requireSnapshot(
      info.address === address,
      'Snapshot address does not match the address statistics.',
    );
    const stats = info.chain_stats;
    const seen = new Set<string>();
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    let fundedCount = 0,
      spentCount = 0,
      funded = 0n,
      spent = 0n,
      imported = 0,
      skipped = 0;
    let resource = firstPage;
    for (let i = 2; i < rows.length - 1; i++) {
      const line = rows[i]!.line;
      const page = parse(pageSchema, readRow(i, resource));
      requireSnapshot(
        page.length > 0 && page.length === Math.min(25, stats.tx_count - seen.size),
        'Incomplete Bitcoin transaction page.',
      );
      resource = firstPage + '/' + page[page.length - 1]!.txid;
      for (const tx of page) {
        requireSnapshot(!seen.has(tx.txid), 'Repeated Bitcoin transaction.');
        seen.add(tx.txid);
        const coinbase = tx.vin.some((v) => v.is_coinbase);
        requireSnapshot(
          !coinbase || (tx.vin.length === 1 && tx.fee === 0),
          'Invalid coinbase transaction.',
        );
        let inputs = 0n,
          outputs = 0n,
          ownInputs = 0,
          ownOutputs = 0;
        for (const v of tx.vin) {
          if (v.is_coinbase) continue;
          inputs += BigInt(v.prevout.value);
          if (v.prevout.scriptpubkey_address === address) {
            ownInputs++;
            spentCount++;
            spent += BigInt(v.prevout.value);
          }
        }
        for (const v of tx.vout) {
          outputs += BigInt(v.value);
          if (v.scriptpubkey_address === address) {
            ownOutputs++;
            fundedCount++;
            funded += BigInt(v.value);
          }
        }
        requireSnapshot(
          ownInputs || ownOutputs,
          'Unrelated transaction in Bitcoin address history.',
        );
        requireSnapshot(
          coinbase || inputs === outputs + BigInt(tx.fee),
          'Bitcoin inputs, outputs and miner fee disagree.',
        );
        observe?.(tx);
        const warn = (en: string, ja: string, eventId?: string) =>
          warnings.push({
            line,
            code: 'assumption',
            ...(eventId ? { eventId } : {}),
            message: tx.txid + ': ' + en,
            messageJa: tx.txid + ': ' + ja,
          });
        if (ownInputs > 0 && ownInputs < tx.vin.length) {
          warn(
            'Multiple addresses supplied inputs. Review the payments and fee before adding ledger events.',
            '複数のアドレスが入力に含まれます。支払額と手数料の負担を確認してから台帳に追加してください。',
          );
          continue;
        }
        const before = events.length;
        const base = {
          accountId,
          timestamp: new Date(tx.status.block_time * 1000).toISOString(),
          sourceRef: 'line ' + line,
        };
        const id = 'bitcoin:' + address + ':';
        tx.vout.forEach((v, index) => {
          if (!v.value) return;
          if (!ownInputs && v.scriptpubkey_address === address) {
            const eventId = id + 'in:' + tx.txid + ':' + index;
            const received = amount(BigInt(v.value));
            events.push({
              ...base,
              kind: 'external_deposit',
              id: eventId,
              received,
              ...(coinbase ? { bitcoinCoinbase: true } : {}),
            });
            if (coinbase)
              warn(
                `Output ${index} paid ${received.quantity} BTC from a block reward. Review whether this deposit was mining income.`,
                `出力 ${index} でブロック報酬から ${received.quantity} BTC を受け取りました。この入庫がマイニング収入に該当するか確認してください。`,
                eventId,
              );
          }
          if (ownInputs && v.scriptpubkey_address !== address)
            events.push({
              ...base,
              kind: 'external_withdrawal',
              id: id + 'out:' + tx.txid + ':' + index,
              sent: amount(BigInt(v.value)),
            });
        });
        if (ownInputs && tx.fee)
          events.push({
            ...base,
            kind: 'fee',
            id: id + 'fee:' + tx.txid,
            fee: amount(BigInt(tx.fee)),
          });
        if (events.length > before) imported++;
        else skipped++;
      }
    }
    requireSnapshot(
      seen.size === stats.tx_count &&
        fundedCount === stats.funded_txo_count &&
        spentCount === stats.spent_txo_count &&
        funded === BigInt(stats.funded_txo_sum) &&
        spent === BigInt(stats.spent_txo_sum),
      'Bitcoin history does not reconcile to the confirmed address statistics.',
    );
    return {
      bitcoinAddress: address,
      events,
      warnings,
      stats: { rows: seen.size, imported, skipped },
    };
  },
} satisfies CsvImporter;

interface BitcoinObservation {
  blockHash: string;
  blockHeight: number;
  confirmedAt: string;
  receivedSats: string;
  spentSats: string;
  transactionFeeSats: string;
}

type Leg = Transaction['vout'][number] | 'coinbase';

interface LegChange {
  kind: 'input' | 'output';
  index: number;
  previous?: Leg;
  current?: Leg;
}

export interface BitcoinSnapshotChange {
  txid: string;
  previous?: BitcoinObservation;
  current?: BitcoinObservation;
  confirmationChanged: boolean;
  transactionChanged: boolean;
  legs: LegChange[];
}

function snapshotEvidence(text: string) {
  requireSnapshot(
    text.length <= bitcoinSnapshotLimit && utf8Length(text) <= bitcoinSnapshotLimit,
    'Bitcoin snapshot exceeds the 4 MiB import limit.',
  );
  const table = toTable(parseCsvRecords(text), columns);
  requireSnapshot(table, 'Expected a Bitcoin address snapshot.');
  const address = bitcoinAddress(table.rows[0]?.cells.bitcoin_mainnet_address ?? '');
  const transactions = new Map<string, { observation: BitcoinObservation; tx: Transaction }>();
  bitcoinSnapshotCsv.parse(table, { accountId: address }, (tx) => {
    let received = 0n,
      spent = 0n;
    for (const out of tx.vout)
      if (out.scriptpubkey_address === address) received += BigInt(out.value);
    for (const { prevout } of tx.vin)
      if (prevout?.scriptpubkey_address === address) spent += BigInt(prevout.value);
    transactions.set(tx.txid, {
      observation: {
        blockHash: tx.status.block_hash,
        blockHeight: tx.status.block_height,
        confirmedAt: new Date(tx.status.block_time * 1000).toISOString(),
        receivedSats: received.toString(),
        spentSats: spent.toString(),
        transactionFeeSats: String(tx.fee),
      },
      tx,
    });
  });
  return { address, tip: table.rows[0]!.cells.esplora_response!, transactions };
}

function changedLegs(a: Transaction, b: Transaction) {
  const changes: LegChange[] = [];
  function compare(kind: LegChange['kind'], before: Leg[], after: Leg[]) {
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const previous = before[i],
        current = after[i];
      if (previous === current) continue;
      if (
        previous &&
        current &&
        previous !== 'coinbase' &&
        current !== 'coinbase' &&
        previous.value === current.value &&
        previous.scriptpubkey_address === current.scriptpubkey_address
      )
        continue;
      changes.push({ kind, index: i, ...(previous && { previous }), ...(current && { current }) });
    }
  }
  const inputLeg = (v: Transaction['vin'][number]): Leg => v.prevout ?? 'coinbase';
  compare('input', a.vin.map(inputLeg), b.vin.map(inputLeg));
  compare('output', a.vout, b.vout);
  return changes;
}

/** Compare complete validated address histories, including transactions without ledger events. */
export function compareBitcoinSnapshots(previousText: string, currentText: string) {
  const previous = snapshotEvidence(previousText),
    current = snapshotEvidence(currentText);
  if (previous.address !== current.address)
    throw new BitcoinAddressMismatchError('Choose two snapshots for the same Bitcoin address.');
  const changes: BitcoinSnapshotChange[] = [];
  let unchanged = 0;
  for (const txid of [
    ...new Set([...previous.transactions.keys(), ...current.transactions.keys()]),
  ].sort()) {
    const a = previous.transactions.get(txid),
      b = current.transactions.get(txid);
    const confirmationChanged =
      !!a &&
      !!b &&
      (a.observation.blockHash !== b.observation.blockHash ||
        a.observation.blockHeight !== b.observation.blockHeight ||
        a.observation.confirmedAt !== b.observation.confirmedAt);
    const legs = a && b ? changedLegs(a.tx, b.tx) : [];
    const transactionChanged = !!a && !!b && (a.tx.fee !== b.tx.fee || legs.length > 0);
    if (a && b && !confirmationChanged && !transactionChanged) unchanged++;
    else
      changes.push({
        txid,
        ...(a && { previous: a.observation }),
        ...(b && { current: b.observation }),
        confirmationChanged,
        transactionChanged,
        legs,
      });
  }
  return {
    address: previous.address,
    previousTip: previous.tip,
    currentTip: current.tip,
    previousCount: previous.transactions.size,
    currentCount: current.transactions.size,
    unchanged,
    changes,
  };
}
