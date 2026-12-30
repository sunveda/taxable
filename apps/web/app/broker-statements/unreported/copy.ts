import type { Lang } from '../../../lib/i18n';

export function worksheetCopy(lang: Lang) {
  const l = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    intro: l(
      'Compare this account’s 2025 ledger sales against all its current saved statements. Check each sale against every Form 1099-DA, Form 1099-B and substitute statement you received, including forms outside Taxable.',
      'この口座の2025年の売却を保存済みの有効な明細すべてと照合します。Taxableの外で受け取ったものも含め、Form 1099-DA、Form 1099-B、代替明細のすべてで各売却の記載を確認してください。',
    ),
    open: l('Open worksheet', '確認表を開く'),
    statements: l('Current statements', '照合対象の明細'),
    none: l(
      'No saved statements for this account in 2025.',
      'この口座の2025年の明細は保存されていません。',
    ),
    noSales: l('No ledger sales for this account in 2025.', 'この口座の2025年の売却はありません。'),
    edit: l('Review corrected statements', '訂正明細を指定'),
    correction: l(
      'For each superseded statement, enter the ID of its final corrected version. Leave current statements blank.',
      '旧明細ごとに、最終の訂正明細のIDを入力してください。現行の明細は空欄のままにしてください。',
    ),
    recheck: l(
      'Cancel to keep the sales you checked and the transaction IDs you entered. Applying corrections clears both so you can review the updated list.',
      'キャンセルすると、チェックした売却と入力した取引IDは保持されます。訂正を反映すると両方がクリアされるため、更新後の一覧を再確認してください。',
    ),
    superseded: l('Superseded statements', '訂正前の明細'),
    comparePair: l('Compare these statements', 'この2件の明細を比較'),
    replacedBy: l('Replaced by', '訂正後の明細ID'),
    apply: l('Apply corrections and review again', '訂正を反映して再確認'),
    cancel: l('Cancel', 'キャンセル'),
    totals: l('Confirmed drafts by box · USD', '確認済みの草案の区分別合計（米ドル）'),
    totalsHint: l(
      'Totals include every confirmed row on this worksheet, even when filters hide some rows. Each column adds the displayed amounts.',
      '絞り込みで非表示の行を含め、この確認表の確認済みの草案を列ごとに合計しています。',
    ),
    boxRows: (box: string, count: number) =>
      l('Box ' + box + ' (' + count + ')', '区分 ' + box + '（' + count + '件）'),
    historyNote: l(
      'Each step shows the whole lot when it was created. A transfer carries basis forward. Do not add these amounts. Source links open in a new tab.',
      '各段階にロット作成時の全数量と取得費を表示しています。移動先に取得費が引き継がれるため、合算しないでください。取引記録は新しいタブで開きます。',
    ),
    ledgerSource: l('Ledger transaction (opens in a new tab)', '台帳の取引（新しいタブで開く）'),
    showLots: (n: number) =>
      l('Show all ' + n + ' lots for this transaction', 'この取引の全' + n + 'ロットを表示'),
    transactionOnly: l('Showing lots for transaction', '表示中の取引'),
    gross: l('Gross ledger proceeds', '台帳上の売却総額'),
    review: l('Ledger sales', '台帳上の売却'),
    checkedOnly: l('Checked sales', 'チェック済みの売却'),
    allAssets: l('All assets', 'すべての資産'),
    reviewChecked: l('Show all checked sales', 'チェック済みの売却をすべて表示'),
    matching: (shown: number, total: number, checked: number) =>
      l(
        'Showing ' + shown + ' of ' + total + ' sales · ' + checked + ' checked',
        '全' + total + '件中' + shown + '件を表示 · チェック済み' + checked + '件',
      ),
    hiddenChecks: (count: number) =>
      l(
        (count === 1 ? 'One checked sale is hidden.' : count + ' checked sales are hidden.') +
          ' Show all checked sales before creating a draft.',
        'チェック済みの売却が' +
          count +
          '件非表示です。草案を作成する前にチェック済みの売却をすべて表示してください。',
      ),
    reported: l('On a current statement', '現行の明細に記載あり'),
    awaiting_confirmation: l('Awaiting confirmation', '確認待ち'),
    draft: l('Confirmed draft', '確認済みの草案'),
    statement_match: l('Uncertain statement match', '明細との対応が不明'),
    engine_issue: l('Open calculation issue', '計算上の未解決事項あり'),
    holding_period: l('Holding period unresolved', '保有期間が未確定'),
    confirmRow: l(
      'I checked every form received and this sale is absent.',
      '受領したすべての明細を確認し、この売却の記載がないことを確認しました。',
    ),
    saleId: l('Sale transaction ID (optional)', '売却取引ID（任意）'),
    submit: l('Create draft rows for selected sales', '選択した売却の草案を作成'),
    interrupted: l(
      'The draft could not be verified. Your checks and transaction IDs are still in this tab. Review them before submitting again.',
      '草案を確認できませんでした。チェックした売却と入力した取引IDはこのタブに残っています。内容を確認してから再度送信してください。',
    ),
    returnToSales: l('Review checked sales', 'チェック済みの売却を確認'),
    reload: l('Start a fresh review', '確認を最初からやり直す'),
    requestOnly: l(
      'Confirmations apply to this download. Reopening the worksheet starts a fresh review.',
      '確認結果は今回のダウンロードに反映されます。確認表を開き直すと新たな確認が始まります。',
    ),
    mismatch: l(
      'The returned drafts did not match your review. Start a fresh review before downloading.',
      '返された下書きが確認内容と一致しません。ダウンロードする前に確認を最初からやり直してください。',
    ),
    unavailable: l(
      'Could not load the account worksheet. Check the account and API connection.',
      '口座の確認表を取得できませんでした。口座名とAPI接続を確認してください。',
    ),
    demo: l(
      'Connect your account API to review your own statements and sales.',
      'ご自身の明細と売却を確認するには、口座のAPIを接続してください。',
    ),
    invalid: l(
      'Enter a ledger alias using 1–64 letters, digits, dots, underscores or hyphens.',
      '台帳の口座名を半角英数字・ピリオド・アンダースコア・ハイフンの1〜64文字で入力してください。',
    ),
    select: l('Select at least one sale to confirm.', '確認する売却を1件以上選択してください。'),
  };
}
