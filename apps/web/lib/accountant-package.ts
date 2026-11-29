import { csvCell } from '@svdt/importers/csv-cell';
import { strToU8, zip } from 'fflate';
import type { Calculation } from './api-types';

const amounts = new Set([
  'amount',
  'quantity',
  'proceeds',
  'sellingCosts',
  'costBasis',
  'gain',
  'value',
  'impactMin',
  'impactMax',
]);

function table<T>(rows: readonly T[], columns: (keyof T & string)[]) {
  const lines = [columns.join(',')];
  for (const row of rows) {
    const fields = columns.map((key) => {
      const value = row[key];
      if (value == null) return '';
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (amounts.has(key) && /^-?\d+(?:\.\d+)?$/.test(text)) return text;
      return csvCell(text);
    });
    lines.push(fields.join(','));
  }
  return strToU8('\uFEFF' + lines.join('\r\n') + '\r\n');
}

// The summary has nested totals. Row-level schedules, including US Form 8949,
// already have disposal references and remain available in calculation.json.
function summaryAmounts(value: object, prefix = ''): { field: string; amount: string }[] {
  return Object.entries(value).flatMap(([key, item]: [string, unknown]) => {
    const field = prefix + key;
    if (typeof item === 'string' && /^-?\d+(?:\.\d+)?$/.test(item))
      return [{ field, amount: item }];
    if (item && typeof item === 'object' && !Array.isArray(item))
      return summaryAmounts(item, field + '.');
    return [];
  });
}

/** Build exclusively from the JSON rendered on the open report page. */
export function accountantPackage(json: string, demo: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const calc: Calculation = JSON.parse(json);
  const readme = [
    'svdt accountant package v1 / 税理士向け資料',
    demo ? 'Demo / サンプルデータ' : 'Account report / アカウントのレポート',
    `Tax year / 対象年: ${calc.taxYear}`,
    `Currency / 通貨: ${calc.reportingCurrency}`,
    `Time zone / タイムゾーン: ${calc.timeZone}`,
    `Rule pack: ${calc.rulePack.id}@${calc.rulePack.version} (${calc.rulePack.status})`,
    `Engine: ${calc.engineVersion}`,
    `Report ID: ${calc.provenance?.reportId ?? 'unavailable / 旧形式'}`,
    `Open issues / 要確認事項: ${calc.issues.length}`,
    '',
    'calculation.json contains the complete report. Use its report ID for offline verification.',
    'summary.csv uses the field names in the calculation summary. Amounts use the report currency.',
    'disposals.csv shows gross proceeds and selling costs separately. issues.csv lists items to review.',
    'CSV timestamps retain their source offsets. Import identifiers and exact decimals as text in spreadsheets.',
    'Original imports and the full transaction ledger can be downloaded separately.',
    '',
    'calculation.json は計算結果の原本です。summary.csv の金額は上記の通貨で表示されます。',
    'disposals.csv の売却額と売却費用は別の列です。issues.csv には確認が必要な項目があります。',
    '表計算ソフトでは識別子と高精度の数値を文字列として読み込んでください。',
    '元のインポートファイルと取引台帳は別途ダウンロードできます。',
  ].join('\n');
  const files = {
    'README.txt': strToU8(readme + '\n'),
    'calculation.json': strToU8(json),
    'summary.csv': table(summaryAmounts(calc.summary), ['field', 'amount']),
    'disposals.csv': table(calc.disposals, [
      'id',
      'eventId',
      'kind',
      'accountId',
      'asset',
      'quantity',
      'acquiredAt',
      'disposedAt',
      'proceeds',
      'sellingCosts',
      'costBasis',
      'gain',
      'term',
      'lotId',
      'basisShortfall',
      'ruleRefs',
    ]),
    'income.csv': table(calc.income, [
      'id',
      'eventId',
      'accountId',
      'asset',
      'quantity',
      'incomeType',
      'receivedAt',
      'taxable',
      'value',
      'ruleRefs',
    ]),
    'expenses.csv': table(calc.expenses, [
      'id',
      'eventId',
      'accountId',
      'asset',
      'quantity',
      'paidAt',
      'value',
      'ruleRefs',
    ]),
    'holdings.csv': table(calc.holdings, ['asset', 'accountId', 'method', 'quantity', 'costBasis']),
    'lots.csv': table(calc.lots, [
      'id',
      'eventId',
      'parentLotId',
      'accountId',
      'asset',
      'acquiredAt',
      'origin',
      'quantity',
      'costBasis',
      'ruleRefs',
    ]),
    'issues.csv': table(
      calc.issues.map((i) => ({
        ...i,
        impactMin: i.impactKnown ? i.impact.min : null,
        impactMax: i.impactKnown ? i.impact.max : null,
      })),
      [
        'id',
        'kind',
        'eventIds',
        'asset',
        'taxYear',
        'message',
        'impactKnown',
        'impactMin',
        'impactMax',
      ],
    ),
    'overrides.csv': table(calc.overrides, ['overrideId', 'eventId', 'status', 'reason']),
    'transfer-matches.csv': table(calc.transferMatches, [
      'transferId',
      'withdrawalId',
      'depositId',
    ]),
  };
  return new Promise((resolve, reject) => {
    zip(files, { level: 1 }, (err, bytes) => {
      if (err) reject(err);
      else resolve(bytes);
    });
  });
}
