import type { Lang } from '../../../lib/i18n';
export function reviewCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    title: l('Verify and compare saved reports', '保存済みレポートの検証と比較'),
    intro: l(
      'Choose a downloaded calculation JSON file, or extract calculation.json from an accountant ZIP. Add a second file to compare revisions. Your browser processes the files on this device.',
      'ダウンロードした計算結果のJSONファイル、または税理士向けZIPから取り出した calculation.json を選択します。改訂版を比較する場合は2件目を追加してください。ファイルはこの端末のブラウザー内で処理されます。',
    ),
    trust: l(
      'Verification checks that the contents match the embedded report ID. Enter an ID saved separately to check that you have the intended report.',
      '検証では内容とファイル内のレポートIDが一致するか確認します。目的のレポートかを確認するには、別途控えたIDを入力してください。',
    ),
    first: l('Original report', '元のレポート'),
    second: l('Revised report (optional)', '改訂版（任意）'),
    id: l('Expected report ID (optional)', '控えておいたレポートID（任意）'),
    remove: l('Remove revised file', '改訂版を外す'),
    verify: l('Verify report', 'レポートを検証'),
    compare: l('Compare reports', 'レポートを比較'),
    busy: l('Checking report files…', 'ファイルを検証中…'),
    verified: l('Report verified', 'レポート検証済み'),
    compared: l('Both reports verified', '両レポート検証済み'),
    before: l('Original', '変更前'),
    after: l('Revised', '変更後'),
    inputs: l('Changed inputs', '変更された入力'),
    unchanged: l('All input fingerprints match.', 'すべての入力のハッシュが一致しています。'),
    output: l('Output changes', '出力の変更'),
    sameOutput: l('The calculation outputs match.', '計算結果は一致しています。'),
    all: l('All output fields', 'すべての出力項目'),
    summary: l('Summary figures', '集計値'),
    noneSummary: l('The summary figures match.', '集計値は一致しています。'),
    filter: l('Show changes to', '表示する変更'),
    path: l('JSON path', 'JSONパス'),
    change: l('Change', '変更種別'),
    added: l('Added', '追加'),
    removed: l('Removed', '削除'),
    modified: l('Modified', '変更'),
    next: l('Next page', '次のページ'),
    previous: l('Previous page', '前のページ'),
    page: l('Page', 'ページ'),
    export: l('Download full comparison (JSON)', '比較結果をすべてダウンロード（JSON）'),
    categories: {
      ledger: l('Transaction ledger', '取引台帳'),
      overrides: l('Corrections', '訂正履歴'),
      prices: l('Price quotes', '価格'),
      openingPositions: l('Opening balances', '期首残高'),
      settings: l('Calculation settings', '計算設定'),
      brokerEvidence: l('Broker statements and confirmations', 'ブローカー明細と確認内容'),
    },
    errors: {
      object: l(
        'Choose a JSON file containing a saved calculation.',
        '保存した計算結果のJSONファイルを選んでください。',
      ),
      manifest: l(
        'This file has missing or unsupported verification information. Choose a calculation with a v1 report ID.',
        '検証情報が見つからないか未対応の形式です。v1のレポートIDが含まれる計算結果を選んでください。',
      ),
      expected: l(
        'The report ID differs from the ID you entered.',
        '入力したIDとレポートIDが異なります。',
      ),
      fingerprint: l(
        'The verification information does not match the report ID.',
        '検証情報がレポートIDと一致しません。',
      ),
      output: l(
        'The saved calculation does not match its recorded output hash.',
        '計算結果が記録された出力のハッシュと一致しません。',
      ),
      json: l(
        'This file is not valid JSON. For a ZIP, extract calculation.json first.',
        'JSONを読み取れません。ZIPの場合は calculation.json を先に取り出してください。',
      ),
      read: l(
        'The file could not be read. Choose it again.',
        'ファイルを読み込めませんでした。選択し直してください。',
      ),
      crypto: l(
        'Open this page over HTTPS or localhost to verify files.',
        'HTTPSまたはlocalhostでこのページを開いて検証してください。',
      ),
      failed: l(
        'The browser could not process this report. You can also verify it with the offline report command.',
        'ブラウザーでこのレポートを処理できませんでした。オフラインのレポート検証コマンドも利用できます。',
      ),
    },
  };
}
