import type { OpeningPosition } from '@svdt/domain';
import type { Lang } from './i18n';
export type BasisCurrency = 'USD' | 'JPY';
export interface OpeningDeclaration {
  currency: BasisCurrency;
  positions: Omit<OpeningPosition, 'reason'>[];
}
export interface OpeningMeta {
  id: string;
  currency: BasisCurrency;
  positionCount: number;
}
export type OpeningBalance = OpeningDeclaration & OpeningMeta;
export const balanceIdPattern = /^[0-9a-f]{64}$/;

export function openingCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    title: l('Opening balances', '期首残高'),
    intro: l(
      'Declare lots you already held before your imported history. Save a declaration, review its lots, then choose whether to apply it to reports in the same currency.',
      'インポート履歴より前から保有していたロットを登録します。保存後に内容を確認し、同じ通貨のレポートに適用するか選べます。',
    ),
    saved: l('Saved declarations', '保存済みの申告'),
    active: l('Applied to reports', 'レポートに適用中'),
    none: l('No saved declarations yet.', '保存済みの申告はありません。'),
    create: l('Enter opening lots', '期首ロットの入力'),
    currency: l('Total cost basis currency', '取得原価合計の通貨'),
    lots: l('Lots', 'ロット'),
    account: l('Ledger account', '台帳の口座名'),
    asset: l('Asset', '資産'),
    asOf: l('Opening instant', '期首の日時'),
    acquired: l('Acquisition instant', '取得日時'),
    quantity: l('Quantity', '数量'),
    basis: l('Total lot cost basis', 'ロット全体の取得原価'),
    dates: l(
      'Include a time zone on each date, for example 2025-01-01T09:00:00+09:00. Use the same opening instant for lots of the same asset in one account.',
      '日時にはタイムゾーンを含めてください（例 2025-01-01T09:00:00+09:00）。同じ口座・資産のロットには共通の期首日時を指定してください。',
    ),
    save: l('Save for review', '保存して確認'),
    add: l('Add another lot', 'ロットを追加'),
    remove: l('Remove lot', 'ロットを外す'),
    upload: l('Import a declaration as JSON', '申告をJSONで取り込む'),
    file: l('Declaration JSON file (up to 4 MiB)', '申告のJSONファイル（4 MiBまで）'),
    example: l('Download example JSON', 'JSONの入力例をダウンロード'),
    invalid: l(
      'Check the declaration fields, dates and decimal amounts.',
      '申告の入力項目、日時、数値を確認してください。',
    ),
    badFile: l(
      'Choose a nonempty JSON file up to 4 MiB.',
      '4 MiB以下の空でないJSONファイルを選んでください。',
    ),
    unavailable: l(
      'Could not load the opening balance. Check the API connection and the declaration ID.',
      '期首残高を取得できませんでした。API接続と申告IDを確認してください。',
    ),
    mismatch: l(
      'The API did not verify the selected opening balance for this report.',
      'APIでレポートに指定した期首残高を確認できませんでした。',
    ),
    demo: l(
      'Connect your account API to save and select opening balances.',
      '期首残高の保存・選択にはご自身の口座のAPIを接続してください。',
    ),
    positions: l('Account and asset pairs', '口座と資産の組み合わせ数'),
    more: l('Next page', '次のページ'),
    back: l('Previous page', '前のページ'),
    clear: l('Clear selection for', '適用解除'),
    apply: l('Use for reports in', 'レポートに適用'),
    download: l('Download saved declaration JSON', '保存済み申告のJSONをダウンロード'),
    scope: l(
      'This browser uses one declaration per currency across report years. Selecting a declaration replaces the previous selection for that currency. The engine applies positions effective through the end of the report year.',
      'このブラウザーでは通貨ごとに1件の申告を各年のレポートで使用します。選択すると、その通貨の以前の選択が置き換わります。計算には対象年末までに有効になったポジションが反映されます。',
    ),
  };
}
