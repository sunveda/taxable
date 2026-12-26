import type { Issue } from './api-types';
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

export function openingCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    previewApply: l('Preview this declaration', '適用後の試算を見る'),
    previewClear: l('Preview removing this declaration', '適用解除後の試算を見る'),
    previewTitle: l('Opening balance preview', '期首残高の試算'),
    unchanged: l(
      'Your current selection is unchanged. This preview covers one year. Confirming changes the selection for all report years in this currency.',
      '現在の選択は変更されていません。試算は1年分です。確定すると、この通貨のすべての年分に選択が適用されます。',
    ),
    previewStale: l(
      'The calculation or selection changed. Reload the preview and check both columns again.',
      '計算結果または選択が変わりました。試算を再読み込みして両方の列を確認してください。',
    ),
    previewError: l(
      'Could not verify comparable reports. Check the declaration, reporting currency and connection, then reload.',
      '比較できるレポートを確認できませんでした。申告内容、通貨、接続を確認し、再読み込みしてください。',
    ),
    current: l('Current', '適用中'),
    proposed: l('Preview', '試算'),
    change: l('Change', '差額'),
    unrounded: l('Before rounding', '端数処理前の金額'),
    roundingUS: l(
      'Form 8949 totals add the gains on individually rounded lines. They can differ from the gain calculated before rounding.',
      'Form 8949の合計は、各明細で端数処理した後の損益を合算するため、処理前の損益と異なる場合があります。',
    ),
    roundingJP: l(
      'The report calculates miscellaneous income from revenue and expenses after dropping fractional yen from each.',
      '雑所得は、収入金額と必要経費のそれぞれで円未満を切り捨ててから計算します。',
    ),
    figures: l('Reported amounts', '申告用の金額'),
    onlyCurrent: l('Only in current', '適用中のみ'),
    onlyProposed: l('Only in preview', '試算のみ'),
    warningDiff: (before: number, after: number) =>
      l(
        `Compare warnings · ${before} only in current, ${after} only in preview`,
        `要確認項目の比較 · 適用中のみ${before}件、試算のみ${after}件`,
      ),
    warningScope: l(
      'An edited warning appears on both sides. Each list follows Fix queue order and shows up to 10 records per page. Open the JSON to check exact values and suggested corrections.',
      '内容が変わった項目は両方に表示されます。それぞれ要確認項目の順に1ページあたり最大10件を表示します。正確な値や修正案はJSONで確認できます。',
    ),
    sameWarnings: l('The warning records are unchanged.', '要確認項目の内容に変更はありません。'),
    warningRecords: l('Warning records (JSON)', '要確認項目の詳細（JSON）'),
    refreshPreview: l('Open a fresh preview', '最新の試算を開く'),
    warnings: l('Items in the Fix queue', '要確認項目'),
    total: l('Total', '合計'),
    noOpening: l('No declaration', '申告なし'),
    inputDetails: l('Declarations and report IDs', '申告とレポートID'),
    reportId: l('Report ID', 'レポートID'),
    remaining: l(
      'Review the remaining items before relying on the preview. These amounts can still change.',
      '試算には未確認の項目があります。金額が変わる可能性があるため、内容をご確認ください。',
    ),
    addFromWarning: l('Add an opening lot', '期首ロットを追加'),
    backToIssues: l('Back to Fix queue', '確認項目に戻る'),
    stale: l(
      'This balance warning or its opening declaration could not be verified. Reopen the warning from the Fix queue.',
      '残高不足または期首残高の申告を確認できませんでした。確認項目から開き直してください。',
    ),
    checkHistory: l(
      'Check for missing imports or transfers first. Add a lot only if your records show you held it before the imported history. The shortfall alone does not establish what you held or paid.',
      'まず取引や振替の取り込み漏れを確認してください。取り込み前からの保有を記録で確認できる場合に限り、ロットを追加してください。不足数量だけでは保有数量や取得原価はわかりません。',
    ),
    gap: (year: number) => l('Recorded shortfall for ' + year + ' ·', year + '年分の不足数量 ·'),
    history: l('Check this wallet’s asset history', 'このウォレットの資産履歴を確認'),
    retained: (n: number) =>
      l(
        'The new declaration will keep all ' +
          n +
          ' existing lots from the selected declaration below.',
        '新しい申告には、適用中の次の申告に含まれる全' + n + 'ロットを引き継ぎます。',
      ),
    first: l(
      'No declaration is selected for this currency. This will start a new one.',
      'この通貨では申告が選択されていないため、新しい申告を作成します。',
    ),
    selectedLot: l('Selected lot', '選択したロット'),
    lotDetails: l('New lot', '追加するロット'),
    already: (n: number) =>
      l(
        'This wallet already has ' +
          n +
          ' lots of this asset. The new lot will use their opening instant.',
        'このウォレットにはすでにこの資産が' + n + 'ロットあります。既存の期首日時を使用します。',
      ),
    reviewFirst: l(
      'Saving leaves your report unchanged. Review the highlighted lot, then decide whether to apply the declaration across report years.',
      '保存だけではレポートは変わりません。強調表示されたロットを確認してから、各年のレポートに適用するか選んでください。',
    ),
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

function validLabel(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

export function openingTarget(issue: Issue) {
  const accountId = issue.params['accountId'];
  const asset = issue.asset;
  if (
    issue.kind !== 'negative_balance' ||
    issue.params['reason'] !== 'account_basis_shortfall' ||
    !validLabel(accountId) ||
    !validLabel(asset) ||
    issue.params['asset'] !== asset
  )
    return null;
  return { accountId, asset };
}
