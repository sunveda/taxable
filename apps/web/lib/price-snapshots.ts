import type { PriceQuote } from '@svdt/domain';
import type { Lang } from './i18n';
export interface PriceMeta {
  id: string;
  quoteCount: number;
}
export type PriceSnapshot = PriceMeta & { quotes: PriceQuote[] };

export function priceCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    previewApply: l('Preview these prices', 'この価格で試算する'),
    previewClear: l('Preview removing these prices', '価格の適用解除後の試算を見る'),
    previewTitle: l('Price snapshot preview', '価格セットの試算'),
    unchanged: l(
      'Your selection is unchanged. This preview covers only the year and jurisdiction shown. Confirming changes prices for all years in both Japan and the US.',
      '現在の選択は変更されていません。試算は表示中の国と年分のみです。確定すると、日本と米国のすべての年分に適用されます。',
    ),
    previewError: l(
      'Could not verify both calculations. Check the price snapshot and your API connection, then reload.',
      '両方の計算結果を確認できませんでした。価格セットとAPI接続を確認して再読み込みしてください。',
    ),
    previewStale: l(
      'Prices or calculation inputs changed. Reload the preview and review both reports again.',
      '価格または計算条件が変わりました。試算を再読み込みして両方のレポートを確認してください。',
    ),
    noSelection: l('No price snapshot', '価格セットの選択なし'),
    inputDetails: l('Price snapshots and report IDs', '価格セットとレポートID'),
    title: l('Saved price quotes', '保存済みの価格'),
    intro: l(
      'Save dated quotes for assets whose values are missing from imported transactions. Review the source and unit price before selecting a snapshot.',
      '取引履歴に価格がない資産について、日時付きの価格を保存できます。価格セットを選択する前に出典と単価を確認してください。',
    ),
    scope: l(
      'One price snapshot applies to all report years and both jurisdictions for this user in this browser. The engine uses its currency and freshness rules to decide which quotes apply.',
      'このブラウザーでは、選択した1組の価格をこの利用者のすべての対象年・両国のレポートで使用します。計算時に通貨と価格の有効期間を判定します。',
    ),
    active: l('Selected snapshot', '選択中の価格セット'),
    saved: l('Saved snapshots', '保存済みの価格セット'),
    none: l('No saved price snapshots yet.', '保存済みの価格セットはありません。'),
    quote: l('Quote', '価格'),
    quotes: l('Quotes', '価格件数'),
    asset: l('Asset', '資産'),
    currency: l('Quote currency', '価格の通貨'),
    price: l('Unit price', '単価'),
    time: l('Quote timestamp', '価格の日時'),
    source: l('Price source', '価格の出典'),
    create: l('Enter price quotes', '価格を入力'),
    add: l('Add quote', '価格を追加'),
    remove: l('Remove quote', '価格を外す'),
    save: l('Save quotes for review', '価格を保存して確認'),
    upload: l('Import a price snapshot', '価格セットの取り込み'),
    file: l('Quotes JSON file (up to 4 MiB)', '価格のJSONファイル（4 MiBまで）'),
    example: l('Download example JSON', 'JSONの入力例をダウンロード'),
    download: l('Download saved quotes', '保存した価格をダウンロード'),
    instructions: l(
      'Enter the price of one unit. Include an offset in the timestamp, such as 2025-04-01T19:00:00+09:00, and identify the source of the quote.',
      '資産1単位あたりの価格を入力します。日時には時差を含め（例 2025-04-01T19:00:00+09:00）、出典を明記してください。',
    ),
    select: l('Use these quotes for reports', 'この価格をレポートに適用'),
    clear: l('Clear selected prices', '価格の適用を解除'),
    next: l('Next page', '次のページ'),
    prev: l('Previous page', '前のページ'),
    unavailable: l(
      'Could not load the price snapshot. Check the API connection and try again.',
      '価格セットを取得できませんでした。API接続を確認して再度お試しください。',
    ),
    invalid: l(
      'Check each quote’s asset, three-letter currency, timestamp with offset, decimal unit price and source.',
      '各価格の資産、英字3文字の通貨、時差付き日時、十進数の単価、出典を確認してください。',
    ),
    badFile: l(
      'Choose a nonempty JSON file up to 4 MiB.',
      '4 MiB以下の空でないJSONファイルを選んでください。',
    ),
    mismatch: l(
      'The API did not verify the selected price snapshot for this report.',
      'APIでレポートに指定した価格セットを確認できませんでした。',
    ),
    demo: l(
      'Connect your account API to manage price snapshots.',
      '価格セットの管理にはご自身の口座のAPIを接続してください。',
    ),
  };
}
