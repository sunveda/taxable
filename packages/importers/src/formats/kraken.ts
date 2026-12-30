import {
  isFiat,
  type AssetAmount,
  type Decimal,
  type LedgerEvent,
  type Timestamp,
} from '@svdt/domain';
import { normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning, type CsvTable } from '../csv';
import type { CsvImporter, ImportContext, ImportResult, ImportWarning } from '../types';
import { parseAmount, parseAmountOrZero, parseTimestamp } from '../values';

/**
 * Kraken "Ledgers" export (ledgers.csv).
 *
 * Fields: txid, refid, time (UTC), type, subtype, aclass, asset, wallet, amount, fee, balance.
 * One row per balance change; rows of the same trade share a `refid`. `amount` is gross and
 * `fee` is charged in the row's own asset.
 */
const KRAKEN_ASSETS: Record<string, string> = {
  XXBT: 'BTC',
  XBT: 'BTC',
  XETH: 'ETH',
  XXDG: 'DOGE',
  XDG: 'DOGE',
  XLTC: 'LTC',
  XXRP: 'XRP',
  XXLM: 'XLM',
  XETC: 'ETC',
  XZEC: 'ZEC',
  XXMR: 'XMR',
  XREP: 'REP',
  XMLN: 'MLN',
  ZUSD: 'USD',
  ZEUR: 'EUR',
  ZJPY: 'JPY',
  ZGBP: 'GBP',
  ZCAD: 'CAD',
  ZAUD: 'AUD',
  ZCHF: 'CHF',
};

/** Strips staking/earn suffixes (ETH.S, DOT.M, ETH2.S, USD.HOLD, …) and legacy X/Z prefixes. */
export function normalizeKrakenAsset(raw: string): string {
  const base = raw.trim().toUpperCase().split('.')[0] ?? '';
  return normalizeTicker(KRAKEN_ASSETS[base] ?? base);
}

/** Moves between Kraken's own sub-wallets (spot ↔ staking/earn/futures). */
const INTERNAL_SUBTYPES = new Set([
  'spottostaking',
  'stakingfromspot',
  'stakingtospot',
  'spotfromstaking',
  'spottofutures',
  'spotfromfutures',
  'allocation',
  'deallocation',
  'migration',
  'autoallocation',
]);

const TRADE_TYPES = new Set(['trade', 'spend', 'receive']);
const UNSUPPORTED_TYPES = new Set(['margin', 'rollover', 'settled', 'adjustment']);

interface Row {
  line: number;
  idLine: number;
  txid: string;
  /** Kraken's staking/earn suffix, including the dot. Empty for spot assets. */
  assetSuffix: string;
  fundingKey: string | null;
  refid: string;
  time: Timestamp;
  type: string;
  subtype: string;
  asset: string;
  amount: Decimal;
  fee: Decimal;
}

const krakenRequiredColumns = ['refid', 'time', 'type', 'asset', 'amount', 'fee'];
const krakenColumns = new Set([...krakenRequiredColumns, 'txid', 'subtype']);

// The fallback participates in trade grouping even when the row is later rejected.
export function krakenLedgerReference(
  refid: string | undefined,
  txid: string | undefined,
  idLine: number,
) {
  return refid || txid || `line${idLine}`;
}

export const krakenLedgersCsv: CsvImporter = {
  id: 'kraken.ledgers.csv.v1',
  name: 'Kraken ledgers (CSV)',
  markets: ['us'],
  format: {
    status: 'unverified',
    sources: [
      'Kraken API: Request Export Report, ledgers fields (https://docs.kraken.com/api-reference/account-data/request-export-report)',
      'Kraken API: Get Ledgers Info, type values (https://docs.kraken.com/api-reference/account-data/get-ledgers-info)',
      'Kraken support: How to interpret Ledger history fields (360001169383)',
    ],
    notes:
      'Margin, rollover and futures settlement are not supported yet. Needs anonymized real exports before enabling.',
  },
  requiredColumns: krakenRequiredColumns,
  parse(table: CsvTable, ctx: ImportContext): ImportResult {
    assertUniqueColumns(table, krakenColumns, 'Kraken');
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const accountId = ctx.accountId;
    let skipped = 0;
    let imported = 0;

    // 1. Read rows.
    const parsedRows: Row[] = [];
    const tradeRefs = new Set<string>();
    const rejectedRefs = new Set<string>();
    const creditedFunding = new Set<string>();
    for (const { line, legacyIdLine: idLine = line, cells, hasExtraValues } of table.rows) {
      const refid = krakenLedgerReference(cells['refid'], cells['txid'], idLine);
      const type = (cells['type'] ?? '').toLowerCase();
      const rawAsset = (cells['asset'] ?? '').trim().toUpperCase();
      const asset = normalizeKrakenAsset(rawAsset);
      const assetSuffix = rawAsset.match(/\..*$/)?.[0] ?? '';
      // Only a shared ledger reference identifies twins. Record credits before
      // validation so a malformed credit cannot promote its pending copy.
      const fundingKey =
        FUNDING.has(type) && cells['refid'] && asset
          ? JSON.stringify([cells['refid'], type, asset, assetSuffix])
          : null;
      if (fundingKey && cells['txid']) creditedFunding.add(fundingKey);
      if (asset !== 'KFEE' && TRADE_TYPES.has(type)) tradeRefs.add(refid);
      if (hasExtraValues) {
        rejectedRefs.add(refid);
        warnings.push(extraValuesWarning(line));
        continue;
      }
      const time = parseTimestamp(cells['time'], 'Z');
      const amount = parseAmount(cells['amount']);
      const fee = parseAmountOrZero(cells['fee']);
      if (!time) {
        rejectedRefs.add(refid);
        warnings.push({
          line,
          code: 'invalid_timestamp',
          message: `Unreadable time "${cells['time'] ?? ''}".`,
        });
        continue;
      }
      if (!amount || !fee) {
        rejectedRefs.add(refid);
        warnings.push({ line, code: 'invalid_number', message: 'amount/fee is not a number.' });
        continue;
      }
      if (!asset) {
        rejectedRefs.add(refid);
        warnings.push({ line, code: 'unrecognized_row', message: 'Missing Kraken asset ticker.' });
        continue;
      }
      parsedRows.push({
        line,
        idLine,
        txid: cells['txid'] ?? '',
        assetSuffix,
        fundingKey,
        refid,
        time,
        type,
        subtype: (cells['subtype'] ?? '').toLowerCase(),
        asset,
        amount,
        fee,
      });
    }

    // A trade is one event across rows. Dropping one row could hide a leg or its fee.
    // Standalone funding movements can share a reference and are validated individually.
    const mixedRefs = new Set<string>();
    for (const r of parsedRows) {
      if (r.asset !== 'KFEE' && tradeRefs.has(r.refid) && !TRADE_TYPES.has(r.type)) {
        mixedRefs.add(r.refid);
      }
    }
    const rows = parsedRows.filter((r) => {
      if (!tradeRefs.has(r.refid)) return true;
      const mixed = mixedRefs.has(r.refid);
      if (!mixed && !rejectedRefs.has(r.refid)) return true;
      warnings.push({
        line: r.line,
        code: 'unrecognized_row',
        message: mixed
          ? `Reference ${r.refid} mixes trade and non-trade rows. Check the transaction reference.`
          : `Trade ${r.refid} has an invalid ledger row. Correct all rows for this reference.`,
      });
      return false;
    });

    // 2. Rows that are not real arrivals or departures.
    const pendingDuplicates = new Set(
      rows.filter((r) => r.txid === '' && r.fundingKey && creditedFunding.has(r.fundingKey)),
    );
    // A nonpositive receipt must not absorb the other side of a valid movement.
    // Suppress pending twins first so they cannot replace an invalid credited row.
    const eligible = rows.filter((row) => {
      if (
        row.type !== 'deposit' ||
        pendingDuplicates.has(row) ||
        row.asset === 'KFEE' ||
        isFiat(row.asset)
      )
        return true;
      if (row.amount.greaterThan(row.fee)) return true;
      warnings.push(invalidReceipt(row));
      return false;
    });
    const stakingPairs: ImportResult['stakingPairs'] = ctx.trackStakingPairs ? [] : undefined;
    const unmatchedStaking: ImportResult['unmatchedStaking'] = ctx.trackStakingPairs
      ? []
      : undefined;
    const internal = findStakingMoves(eligible, pendingDuplicates, stakingPairs, unmatchedStaking);

    // 3. Group by refid, keeping file order.
    const groups = new Map<string, Row[]>();
    for (const r of eligible) {
      const g = groups.get(r.refid) ?? [];
      g.push(r);
      groups.set(r.refid, g);
    }

    for (const [refid, group] of groups) {
      const id = `kraken:${accountId}:${refid}`;
      const warnAll = (code: ImportWarning['code'], message: string): void => {
        for (const g of group) warnings.push({ line: g.line, code, message });
      };
      // KFEE are fee credits, not an asset the user can sell; they never affect basis.
      const real = group.filter((g) => g.asset !== 'KFEE');
      if (real.length === 0) {
        skipped += group.length;
        continue;
      }

      if (tradeRefs.has(refid)) {
        if (real.some((g) => g.amount.isZero())) {
          warnAll('invalid_number', `Trade ${refid} has a zero-quantity leg.`);
          continue;
        }
        const out = real.filter((g) => g.amount.isNegative());
        const inn = real.filter((g) => g.amount.isPositive());
        if (out.length !== 1 || inn.length !== 1) {
          warnAll(
            'unrecognized_row',
            `Trade ${refid}: expected one outgoing and one incoming row, found ${out.length} and ${inn.length}.`,
          );
          continue;
        }
        const sent = out[0]!;
        const recv = inn[0]!;
        // Every fee is a cost of this trade, decided by leg, never by row order. A trade holds
        // one fee: a single fee is kept as it is. With a fee on both legs, the sent leg's fee
        // is kept and the received leg's is netted into what arrived (fewer units received,
        // so a higher basis per unit), as a fee taken from the proceeds of a trade is.
        const both = !sent.fee.isZero() && !recv.fee.isZero();
        const kept = !sent.fee.isZero() ? sent : !recv.fee.isZero() ? recv : null;
        const recvQty = both ? recv.amount.minus(recv.fee) : recv.amount;
        if (!recvQty.greaterThan(0)) {
          warnAll(
            'invalid_number',
            `Trade ${refid} must have a positive received quantity after fees.`,
          );
          continue;
        }
        events.push({
          kind: 'trade',
          id,
          timestamp: real[0]!.time,
          accountId,
          sent: { asset: sent.asset, quantity: sent.amount.abs().toFixed() },
          received: { asset: recv.asset, quantity: recvQty.toFixed() },
          ...(kept ? { fee: { asset: kept.asset, quantity: kept.fee.toFixed() } } : {}),
          sourceRef: `lines ${group.map((g) => g.line).join(',')}`,
        });
        imported += real.length;
        skipped += group.length - real.length; // KFEE fee-credit rows
        continue;
      }

      for (const r of real) {
        const sourceRef = `lines ${r.line}`;
        const rowId = `kraken:${accountId}:${r.txid || `${refid}:${r.idLine}`}`;
        const amount: AssetAmount = { asset: r.asset, quantity: r.amount.abs().toFixed() };
        const fiatRow = isFiat(r.asset);
        if (
          INTERNAL_SUBTYPES.has(r.subtype) ||
          (r.type === 'earn' && r.subtype !== 'reward') ||
          internal.has(r) ||
          pendingDuplicates.has(r)
        ) {
          skipped++;
          continue;
        }
        if (UNSUPPORTED_TYPES.has(r.type)) {
          warnings.push({
            line: r.line,
            code: 'unsupported_type',
            message: `Kraken "${r.type}" entries are not supported yet.`,
          });
          continue;
        }
        switch (r.type) {
          case 'deposit':
            if (fiatRow) skipped++;
            else {
              const received = netReceipt(r, warnings);
              if (!received) break;
              events.push({
                kind: 'external_deposit',
                id: rowId,
                timestamp: r.time,
                accountId,
                received,
                sourceRef,
              });
              imported++;
              notePendingFunding(r, warnings);
            }
            break;
          case 'withdrawal':
            if (fiatRow) skipped++;
            else {
              if (!r.amount.isZero()) {
                events.push({
                  kind: 'external_withdrawal',
                  id: rowId,
                  timestamp: r.time,
                  accountId,
                  sent: amount,
                  sourceRef,
                });
              } else if (!r.fee.greaterThan(0)) {
                warnings.push({
                  line: r.line,
                  code: 'invalid_number',
                  message: 'A zero-amount Kraken withdrawal needs a positive fee.',
                });
                break;
              }
              if (!r.fee.isZero()) events.push(feeEvent(`${rowId}:fee`, r, accountId, sourceRef));
              imported++;
              notePendingFunding(r, warnings);
            }
            break;
          case 'staking':
          case 'earn':
          case 'dividend':
          case 'credit':
          case 'nft_rebate': {
            if (!r.amount.isPositive()) {
              warnings.push({
                line: r.line,
                code: 'unrecognized_row',
                message: `Negative ${r.type} entry is not understood.`,
              });
              break;
            }
            const received = netReceipt(r, warnings);
            if (!received) break;
            events.push({
              kind: 'income',
              id: rowId,
              timestamp: r.time,
              accountId,
              incomeType: r.type === 'staking' || r.type === 'earn' ? 'staking' : 'other',
              received,
              sourceRef,
            });
            imported++;
            break;
          }
          case 'transfer':
            if (r.amount.isZero() && !fiatRow) {
              warnings.push({
                line: r.line,
                code: 'invalid_number',
                message: 'Kraken transfer amount must be nonzero.',
              });
            } else if (r.amount.isPositive() && !fiatRow) {
              // Often an airdrop or fork credit; we can't tell which, so it becomes a deposit
              // with unknown basis and the engine's fix queue asks the user.
              events.push({
                kind: 'external_deposit',
                id: rowId,
                timestamp: r.time,
                accountId,
                received: amount,
                sourceRef,
              });
              warnings.push({
                line: r.line,
                code: 'assumption',
                message:
                  'Kraken "transfer" credit imported as a deposit with unknown basis; it may be an airdrop.',
              });
              imported++;
            } else {
              warnings.push({
                line: r.line,
                code: 'unrecognized_row',
                message: 'Kraken "transfer" debit is not understood.',
              });
            }
            break;
          default:
            warnings.push({
              line: r.line,
              code: 'unknown_type',
              message: `Unknown Kraken ledger type "${r.type}".`,
            });
        }
      }
      skipped += group.length - real.length;
    }

    return {
      events,
      warnings,
      stats: { rows: table.rows.length, imported, skipped },
      ...(stakingPairs?.length ? { stakingPairs } : {}),
      ...(unmatchedStaking?.length ? { unmatchedStaking } : {}),
    };
  },
};

function notePendingFunding(row: Row, warnings: ImportWarning[]): void {
  if (row.txid !== '') return;
  warnings.push({
    line: row.line,
    code: 'assumption',
    message: `Kraken ${row.type} has no txid and no credited row; treated as completed.`,
  });
}

function netReceipt(row: Row, warnings: ImportWarning[]): AssetAmount | null {
  const net = row.amount.minus(row.fee);
  if (net.greaterThan(0)) return { asset: row.asset, quantity: net.toFixed() };
  warnings.push(invalidReceipt(row));
  return null;
}

function invalidReceipt(row: Row): ImportWarning {
  return {
    line: row.line,
    code: 'invalid_number',
    message: `Kraken ${row.type} must have a positive received quantity after fees.`,
  };
}

function feeEvent(id: string, r: Row, accountId: string, sourceRef: string): LedgerEvent {
  return {
    kind: 'fee',
    id,
    timestamp: r.time,
    accountId,
    fee: { asset: r.asset, quantity: r.fee.toFixed() },
    sourceRef,
  };
}

const FUNDING = new Set(['deposit', 'withdrawal']);
const STAKING_WINDOW_MS = 14 * 24 * 3_600_000;

type SpotCandidate = { row: Row; time: number };

// For staking look backwards from the deposit, for unstaking look forwards
// from the withdrawal. Sorting by signed time makes both searches ascending.
function firstEligible(candidates: SpotCandidate[], time: number): number {
  let low = 0;
  let high = candidates.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (candidates[mid]!.time < time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function quantityMatches(left: Row, right: Row): boolean {
  const a = left.amount.abs();
  const b = right.amount.abs();
  const big = a.greaterThan(b) ? a : b;
  return !big.isZero() && a.minus(b).abs().lessThanOrEqualTo(big.times('0.02'));
}

/**
 * Moving coins between spot and staking shows up as a withdrawal of one form of the asset
 * and a deposit of the other (DOT → DOT.S, or back). Both stay in the same account, so
 * neither is an arrival or departure. Rows on a staking asset are always internal; the
 * spot-side row is paired with the closest staking row of the same quantity (≤ 2% apart,
 * spot side first when staking, staking side first when unstaking, within 14 days).
 */
function findStakingMoves(
  rows: readonly Row[],
  pendingDuplicates: ReadonlySet<Row>,
  pairs: ImportResult['stakingPairs'],
  unmatched: ImportResult['unmatchedStaking'],
): Set<Row> {
  const internal = new Set<Row>();
  const funding = rows.filter((r) => FUNDING.has(r.type) && !pendingDuplicates.has(r));
  const spots = new Map<string, { candidates: SpotCandidate[]; firstUnused: number }>();
  for (const row of funding) {
    if (row.assetSuffix) continue;
    const key = row.type + ':' + row.asset;
    let group = spots.get(key);
    if (!group) {
      group = { candidates: [], firstUnused: 0 };
      spots.set(key, group);
    }
    const time = Date.parse(row.time);
    group.candidates.push({ row, time: row.type === 'withdrawal' ? -time : time });
  }
  for (const { candidates } of spots.values()) {
    // Stable sorting preserves file order for equally close candidates.
    candidates.sort((a, b) => a.time - b.time);
  }

  for (const s of funding) {
    if (!s.assetSuffix) continue;
    internal.add(s);
    const staking = s.type === 'deposit';
    const direction = staking ? 'stake' : 'unstake';
    const group = spots.get((staking ? 'withdrawal:' : 'deposit:') + s.asset);
    if (!group) {
      unmatched?.push({ direction, stakingLine: s.line, reason: 'no_spot' });
      continue;
    }
    const time = Date.parse(s.time) * (staking ? -1 : 1);
    const { candidates } = group;
    const start = firstEligible(candidates, time);
    const end = time + STAKING_WINDOW_MS;
    let best: Row | undefined;
    for (let i = Math.max(start, group.firstUnused); i < candidates.length; i++) {
      const candidate = candidates[i]!;
      if (candidate.time > end) break;
      if (!internal.has(candidate.row) && quantityMatches(s, candidate.row)) {
        best = candidate.row;
        break;
      }
    }
    if (best) {
      internal.add(best);
      while (
        group.firstUnused < candidates.length &&
        internal.has(candidates[group.firstUnused]!.row)
      ) {
        group.firstUnused++;
      }
      pairs?.push({ direction, spotLine: best.line, stakingLine: s.line });
    } else if (unmatched) {
      // Only a preview needs to distinguish unavailable matches from quantity mismatches.
      let reason: (typeof unmatched)[number]['reason'] = 'time';
      for (let i = start; i < candidates.length && candidates[i]!.time <= end; i++) {
        const candidate = candidates[i]!.row;
        reason = 'quantity';
        if (internal.has(candidate) && quantityMatches(s, candidate)) {
          reason = 'already_paired';
          break;
        }
      }
      unmatched.push({ direction, stakingLine: s.line, reason });
    }
  }
  return internal;
}
