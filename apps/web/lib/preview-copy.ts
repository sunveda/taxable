import type { Lang } from './i18n';
export function previewCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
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
    lines: l('Changed report lines', '変更のある明細'),
    gainChange: l('Change in gain', '損益の差額'),
    valueChange: l('Change in value', '評価額の差額'),
    disposal: l('Disposal', '譲渡'),
    income: l('Income', '受取'),
    expense: l('Expense', '経費'),
    lineScope: l(
      'Disposals, income and expenses before rounding. A different source can change a line even when its amount stays the same. Expand the records to check lot IDs and other details.',
      '端数処理前の譲渡・受取・経費の明細です。金額が同じでも評価根拠の違いを含みます。詳細を開くとロットIDなどを確認できます。',
    ),
    noLineChanges: l(
      'No disposal, income or expense lines changed.',
      '譲渡・受取・経費の明細に変更はありません。',
    ),
    lineRecords: l('Line records (JSON)', '明細の詳細（JSON）'),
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
    reportId: l('Report ID', 'レポートID'),
    remaining: l(
      'Review the remaining items before relying on the preview. These amounts can still change.',
      '試算には未確認の項目があります。金額が変わる可能性があるため、内容をご確認ください。',
    ),
  };
}
