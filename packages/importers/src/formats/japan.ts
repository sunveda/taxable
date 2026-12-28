import type { AssetAmount, Decimal, IncomeType, LedgerEvent } from '@svdt/domain';
import { isFiatTicker, normalizeTicker } from '../assets';
import { assertUniqueColumns, extraValuesWarning, normalizeHeader, type CsvTable } from '../csv';
import type { CsvImporter, ImportContext, ImportResult, ImportWarning } from '../types';
import { parseAmountOrZero, parseTimestamp, RowIds } from '../values';
import { countLines } from './canonical';

/** Japanese exchanges export local time without an offset; Japan has no DST. */
const JST = '+09:00';

/**
 * Income keywords in 取引種別. Applied only to rows where the user received crypto and gave
 * nothing up; anything else that matches none of them becomes a deposit with unknown basis.
 */
function incomeTypeFromLabel(label: string): IncomeType | null {
  if (/ステーキング|staking/i.test(label)) return 'staking';
  if (/貸暗号資産|貸仮想通貨|貸コイン|レンディング|利息|lending|interest/i.test(label))
    return 'interest';
  if (/エアドロップ|配布|airdrop/i.test(label)) return 'airdrop';
  if (/ハードフォーク|分岐|fork/i.test(label)) return 'hard_fork';
  if (/報酬|キャンペーン|プレゼント|紹介|reward|bonus/i.test(label)) return 'other';
  return null;
}

function missingCurrency(line: number, column: string): ImportWarning {
  return {
    line,
    code: 'unrecognized_row',
    message: `数量がゼロでない場合は「${column}」が必要です (missing currency in ${column}).`,
  };
}

interface Side {
  asset: string;
  quantity: Decimal;
  /** JPY value of this amount, when the file states it. */
  valueJpy?: Decimal;
}

/**
 * Turns one row's increase/decrease/fee into events. Shared by both Japanese formats:
 * the structure, not the type label, decides what happened.
 */
function rowToEvents(args: {
  id: string;
  timestamp: string;
  accountId: string;
  incomeType: IncomeType | null;
  increase: Side | null;
  decrease: Side | null;
  fee: Side | null;
  sourceRef: string;
}): { events: LedgerEvent[]; skipped: boolean; assumption?: string } {
  const { id, timestamp, accountId, incomeType, increase, decrease, fee, sourceRef } = args;
  const amt = (s: Side): AssetAmount => ({
    asset: normalizeTicker(s.asset),
    quantity: s.quantity.abs().toFixed(),
  });
  /** The amount, carrying the file's JPY value when it states one for a crypto leg. */
  const valued = (s: Side): AssetAmount =>
    s.valueJpy && !isFiatTicker(s.asset)
      ? { ...amt(s), value: { amount: s.valueJpy.toFixed(), currency: 'JPY' } }
      : amt(s);
  const feeAmt = fee && !fee.quantity.isZero() ? valued(fee) : undefined;

  if (increase && decrease) {
    return {
      events: [
        {
          kind: 'trade',
          id,
          timestamp,
          accountId,
          sent: valued(decrease),
          received: valued(increase),
          ...(feeAmt ? { fee: feeAmt } : {}),
          sourceRef,
        },
      ],
      skipped: false,
    };
  }
  const events: LedgerEvent[] = [];
  if (increase) {
    if (isFiatTicker(increase.asset)) return { events: feeEvents(), skipped: true };
    if (incomeType) {
      events.push({
        kind: 'income',
        id,
        timestamp,
        accountId,
        incomeType,
        received: valued(increase),
        sourceRef,
      });
    } else {
      events.push({
        kind: 'external_deposit',
        id,
        timestamp,
        accountId,
        received: valued(increase),
        sourceRef,
      });
    }
    return { events: [...events, ...feeEvents()], skipped: false };
  }
  if (decrease) {
    if (isFiatTicker(decrease.asset)) return { events: feeEvents(), skipped: true };
    events.push({
      kind: 'external_withdrawal',
      id,
      timestamp,
      accountId,
      sent: valued(decrease),
      sourceRef,
    });
    return { events: [...events, ...feeEvents()], skipped: false };
  }
  if (feeAmt) return { events: feeEvents(), skipped: false };
  return { events: [], skipped: true };

  function feeEvents(): LedgerEvent[] {
    return feeAmt
      ? [{ kind: 'fee', id: `${id}:fee`, timestamp, accountId, fee: feeAmt, sourceRef }]
      : [];
  }
}

const industryRequiredColumns = [
  '取引日時',
  '取引種別',
  '増加通貨名',
  '増加数量',
  '減少通貨名',
  '減少数量',
];
const industryColumns = new Set([...industryRequiredColumns, '手数料通貨', '手数料数量']);
const rewardColumns = new Set([...industryColumns, '社名', '備考']);

function industryReceiptIncome(
  cells: Record<string, string>,
  increase: Side | null,
): IncomeType | null {
  const type = cells['取引種別'] ?? '';
  if (cells['社名'] === 'コインチェック株式会社' && increase?.quantity.gt(0)) {
    // Coincheck marks rewards in 備考. Match the entire marker so free text
    // about a previous reward cannot reclassify an ordinary receipt.
    const remark = cells['備考'];
    if (type === '受取' && remark === 'エアドロップ') return 'airdrop';
    if ((type === '受取' || type === 'その他') && remark === 'ステーキング報酬') return 'staking';
  }
  return incomeTypeFromLabel(type);
}

/**
 * 業界標準フォーマット: the industry-standard trade history CSV offered by Coincheck,
 * based on the JCBA reference format. Columns describe each row as an increase, a
 * decrease and a fee. Receipt labels can further identify income.
 */
export const jpIndustryStandardCsv: CsvImporter = {
  id: 'jp.industry-standard.csv.v1',
  name: '業界標準フォーマット (Coincheck and others)',
  markets: ['jp'],
  format: {
    status: 'unverified',
    sources: [
      'Coincheck FAQ: 業界標準フォーマットでの取引履歴（CSV）の仕様 (JST timestamps, confirmed trades only)',
      'Coincheck CSV fields: https://faq.coincheck.com/answer/6886c199cdb5e873b74c73df/',
      'Staking receipts: https://faq.coincheck.com/answer/6875ea449cb3d9ba8e3572c6/',
      'Airdrop receipts: https://faq.coincheck.com/answer/6880b55cf8887fd2d09b45a7/',
      'JCBA 暗号資産取引履歴の参考フォーマット (2021-11-12), not yet reviewed directly',
    ],
    notes:
      'Coincheck includes trading-account staking rewards here. Lending-account staking rewards use a separate CSV.',
  },
  requiredColumns: industryRequiredColumns,
  parse(table: CsvTable, ctx: ImportContext): ImportResult {
    // Remarks are only interpreted when the report also identifies its issuer.
    const readsRemarks = table.header.includes('社名') && table.header.includes('備考');
    assertUniqueColumns(
      table,
      readsRemarks ? rewardColumns : industryColumns,
      'Japanese industry standard',
    );
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    const ids = new RowIds(`jpstd:${ctx.accountId}`);
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    let skipped = 0;

    for (const { line, cells, hasExtraValues } of table.rows) {
      if (hasExtraValues) {
        // Keep later identical rows on the occurrence IDs used by older imports.
        const id = ids.next(cells);
        priorEventIdsByLine.set(line, [id, id + ':fee']);
        warnings.push(extraValuesWarning(line, 'ja'));
        continue;
      }
      const timestamp = parseTimestamp(cells['取引日時'], JST);
      if (!timestamp) {
        warnings.push({
          line,
          code: 'invalid_timestamp',
          message: `取引日時を読み取れません: "${cells['取引日時'] ?? ''}"`,
        });
        continue;
      }
      const side = (assetCol: string, qtyCol: string): Side | null | 'invalid' => {
        const asset = (cells[assetCol] ?? '').trim();
        const q = parseAmountOrZero(cells[qtyCol]);
        if (q === null) {
          warnings.push({
            line,
            code: 'invalid_number',
            message: `「${qtyCol}」が数値ではありません (invalid quantity).`,
          });
          return 'invalid';
        }
        if (q.isZero()) return null;
        if (qtyCol === '増加数量' && q.lt(0)) {
          warnings.push({
            line,
            code: 'invalid_number',
            message: '「増加数量」が負の値です。元の明細を確認してください (negative increase).',
          });
          if (!asset) return 'invalid';
        }
        if (!asset) {
          warnings.push(missingCurrency(line, assetCol));
          return 'invalid';
        }
        return { asset, quantity: q };
      };
      const increase = side('増加通貨名', '増加数量');
      const decrease = side('減少通貨名', '減少数量');
      const fee = side('手数料通貨', '手数料数量');
      if (increase === 'invalid' || decrease === 'invalid' || fee === 'invalid') continue;
      // Older parsers assigned IDs before normalizing the signed quantities.
      const id = ids.next(cells);
      if (increase?.quantity.lt(0)) {
        priorEventIdsByLine.set(line, [id, id + ':fee']);
        continue;
      }
      const r = rowToEvents({
        id,
        timestamp,
        accountId: ctx.accountId,
        incomeType: industryReceiptIncome(cells, increase),
        increase,
        decrease,
        fee,
        sourceRef: `line ${line}`,
      });
      events.push(...r.events);
      if (r.skipped && r.events.length === 0) skipped++;
    }
    return {
      events,
      warnings,
      ...(priorEventIdsByLine.size && { priorEventIdsByLine }),
      stats: {
        rows: table.rows.length,
        imported: table.rows.length - skipped - countLines(warnings),
        skipped,
      },
    };
  },
};

function isAssetLockRemark(remark: string | undefined): boolean {
  return (
    remark === 'AssetLock Start' || remark === 'AssetLock End' || remark === 'AssetLock Cancel'
  );
}

type RetainedRows = { header: string[]; rows: { line: number; fields: string[] }[] };

export function jpIncreaseReviews(importerId: string | undefined, source: RetainedRows) {
  if (importerId !== jpIndustryStandardCsv.id) return [];
  const columns = source.header.flatMap((name, index) =>
    normalizeHeader(name) === '増加数量' ? [index] : [],
  );
  if (!columns.length) return [];
  const code = columns.length > 1 ? 'jp_ambiguous_increase' : 'jp_negative_increase';
  return source.rows
    .filter(({ fields }) => columns.some((i) => parseAmountOrZero(fields[i])?.lt(0)))
    .map(({ line }) => ({ line, code }) as const);
}

function bitflyerRemarkColumns(importerId: string | undefined, header: string[]) {
  return importerId === bitflyerCsv.id
    ? header.flatMap((name, index) => (normalizeHeader(name) === '備考' ? [index] : []))
    : [];
}

function assetLockLinesIn(source: RetainedRows, columns: number[]) {
  if (!columns.length) return [];
  return source.rows
    .filter(({ fields }) => columns.some((column) => isAssetLockRemark(fields[column]?.trim())))
    .map(({ line }) => line);
}

/** Historical imports used the first remarks column to interpret the row. */
export function bitflyerAssetLockLines(
  importerId: string | undefined,
  source: RetainedRows,
): number[] {
  return assetLockLinesIn(source, bitflyerRemarkColumns(importerId, source.header).slice(0, 1));
}

/** A retained file can predate the importer's duplicate-heading check. */
export function bitflyerAssetLockReviews(importerId: string | undefined, source: RetainedRows) {
  const columns = bitflyerRemarkColumns(importerId, source.header);
  const code = columns.length > 1 ? 'bitflyer_ambiguous_remarks' : 'bitflyer_asset_lock';
  return assetLockLinesIn(source, columns).map((line) => ({ line, code }) as const);
}

const bitflyerRequiredColumns = [
  '取引日時',
  '取引種別',
  '通貨1',
  '通貨1数量',
  '通貨2',
  '通貨2数量',
];
const bitflyerColumns = new Set([
  ...bitflyerRequiredColumns,
  '通貨',
  '手数料',
  '手数料(JPY)',
  '通貨1の対円レート',
  '備考',
]);

/**
 * bitFlyer 取引履歴 (TradeHistory_*.csv). 13-column version, or 15 columns with
 * 手数料(JPY) and 課税区分:
 *   取引日時, 通貨, 取引種別, 取引価格, 通貨1, 通貨1数量, 手数料, 通貨1の対円レート,
 *   通貨2, 通貨2数量, [手数料(JPY), 課税区分,] 自己・媒介, 注文 ID, 備考
 *
 * Quantities are read as signed (+ received, − given up). A two-sided row whose signs
 * don't oppose is reported, not guessed.
 */
export const bitflyerCsv: CsvImporter = {
  id: 'bitflyer.trade-history.csv.v1',
  name: 'bitFlyer 取引履歴 (CSV)',
  markets: ['jp'],
  format: {
    status: 'unverified',
    sources: [
      'bitFlyer trade report guide (2018), fee denomination: https://bitflyer.com/pub/trade-report-renewal-and-virtual-currency-taxes-ja.pdf',
      'bitFlyer AssetLock remarks in trade history: https://bitflyer.com/ja-jp/faq/37-12',
      'Column lists per CryptoLinC and Cryptact bitFlyer guides (13- and 15-column versions)',
    ],
    notes:
      'The signed trade legs and the fee currency on rows without a trading pair still need confirmation against real exports.',
  },
  requiredColumns: bitflyerRequiredColumns,
  parse(table: CsvTable, ctx: ImportContext): ImportResult {
    assertUniqueColumns(table, bitflyerColumns, 'bitFlyer');
    const events: LedgerEvent[] = [];
    const warnings: ImportWarning[] = [];
    let skipped = 0;
    const priorEventIdsByLine = new Map<number, readonly string[]>();
    const ids = new RowIds(`bitflyer:${ctx.accountId}`);

    for (const { line, cells, hasExtraValues } of table.rows) {
      const remark = cells['備考'];
      if (isAssetLockRemark(remark)) {
        const id = ids.next(cells);
        priorEventIdsByLine.set(line, [id, id + ':fee']);
        warnings.push({
          line,
          code: 'unsupported_type',
          message: `「${remark}」はアセットロックの移転です。この行は未取り込みです。手数料と過去の取り込みを確認してください。 (AssetLock movement. Row excluded. Review any fees and earlier imports.)`,
        });
        continue;
      }
      if (hasExtraValues) {
        // Keep later identical rows on the occurrence IDs used by older imports.
        const id = ids.next(cells);
        priorEventIdsByLine.set(line, [id, id + ':fee']);
        warnings.push(extraValuesWarning(line, 'ja'));
        continue;
      }
      const timestamp = parseTimestamp(cells['取引日時'], JST);
      if (!timestamp) {
        warnings.push({
          line,
          code: 'invalid_timestamp',
          message: `取引日時を読み取れません: "${cells['取引日時'] ?? ''}"`,
        });
        continue;
      }
      const q1 = parseAmountOrZero(cells['通貨1数量']);
      const q2 = parseAmountOrZero(cells['通貨2数量']);
      const feeQty = parseAmountOrZero(cells['手数料']);
      const feeJpy = parseAmountOrZero(cells['手数料(JPY)']);
      const rate = parseAmountOrZero(cells['通貨1の対円レート']);
      if (!q1 || !q2 || !feeQty || !feeJpy) {
        warnings.push({
          line,
          code: 'invalid_number',
          message: '数量が数値ではありません (quantity is not a number).',
        });
        continue;
      }
      if (!rate || rate.lt(0)) {
        warnings.push({
          line,
          code: 'invalid_number',
          message: '「通貨1の対円レート」は0以上の数値で入力してください (invalid JPY rate).',
        });
        continue;
      }
      const c1 = (cells['通貨1'] ?? '').trim();
      const c2 = (cells['通貨2'] ?? '').trim();
      if (!c1 && (!q1.isZero() || !feeQty.isZero())) {
        warnings.push(missingCurrency(line, '通貨1'));
        continue;
      }
      if (!c2 && !q2.isZero()) {
        warnings.push(missingCurrency(line, '通貨2'));
        continue;
      }
      const legs: Side[] = [];
      if (!q1.isZero()) legs.push({ asset: c1, quantity: q1 });
      if (!q2.isZero()) legs.push({ asset: c2, quantity: q2 });
      const increase = legs.filter((l) => l.quantity.isPositive());
      const decrease = legs.filter((l) => l.quantity.isNegative());
      if (legs.length === 2 && (increase.length !== 1 || decrease.length !== 1)) {
        warnings.push({
          line,
          code: 'unrecognized_row',
          message:
            '通貨1数量と通貨2数量の符号が対になっていません (both sides have the same sign).',
        });
        continue;
      }

      // The charged fee and its optional JPY valuation describe one payment.
      let fee: Side | null = null;
      if (!feeQty.isZero()) {
        let feeAsset = c1;
        const pair = (cells['通貨'] ?? '').split(/[/／]/);
        const hasTradePair = legs.length === 2 && pair.length > 1;
        if (hasTradePair) {
          const [base, quote] = pair.map(normalizeTicker);
          const first = normalizeTicker(c1);
          const second = normalizeTicker(c2);
          if (
            pair.length !== 2 ||
            base === quote ||
            !((base === first && quote === second) || (base === second && quote === first))
          ) {
            warnings.push({
              line,
              code: 'unrecognized_row',
              message:
                '通貨ペアと通貨1・通貨2が一致しません (trade pair does not match the fee-bearing trade).',
            });
            continue;
          }
          feeAsset = base;
        }
        const cryptoFee = !isFiatTicker(feeAsset);
        if (cryptoFee && feeJpy.lt(0)) {
          warnings.push({
            line,
            code: 'invalid_number',
            message:
              '暗号資産手数料の「手数料(JPY)」が負の値です (negative JPY valuation for a crypto fee).',
          });
          continue;
        }
        if (!hasTradePair) {
          warnings.push({ line, code: 'assumption', message: '手数料 assumed to be in 通貨1.' });
        }
        fee = {
          asset: feeAsset,
          quantity: feeQty,
          ...(cryptoFee && !feeJpy.isZero() && { valueJpy: feeJpy }),
        };
      } else if (!feeJpy.isZero()) {
        fee = { asset: 'JPY', quantity: feeJpy };
      }

      // 通貨1の対円レート values the 通貨1 leg in yen, whichever side it is on. On a
      // crypto-for-crypto trade that is the only price the file gives.
      const withRate = (leg: Side | undefined): Side | null =>
        !leg
          ? null
          : leg.asset === c1 && !rate.isZero()
            ? { ...leg, valueJpy: leg.quantity.abs().times(rate) }
            : leg;
      const inc = withRate(increase[0]);
      const r = rowToEvents({
        id: ids.next(cells),
        timestamp,
        accountId: ctx.accountId,
        incomeType: incomeTypeFromLabel(cells['取引種別'] ?? ''),
        increase: inc,
        decrease: withRate(decrease[0]),
        fee,
        sourceRef: `line ${line}`,
      });
      events.push(...r.events);
      if (r.skipped && r.events.length === 0) skipped++;
    }
    return {
      events,
      warnings,
      priorEventIdsByLine,
      stats: {
        rows: table.rows.length,
        imported: table.rows.length - skipped - countLines(warnings),
        skipped,
      },
    };
  },
};
