import type { Lang } from '../../lib/i18n';

export function brokerCopy(lang: Lang) {
  const label = (en: string, ja: string) => (lang === 'ja' ? ja : en);
  return {
    title: label('US broker statements (1099-DA)', '米国のブローカー明細（1099-DA）'),
    unreported: label(
      'Review sales absent from broker forms (2025)',
      'ブローカー明細に記載のない売却を確認（2025年）',
    ),
    intro: label(
      'Compare a broker’s reported USD figures with sales in the same ledger account and year.',
      'ブローカーが報告した米ドル建ての金額と、同じ口座・年の台帳上の売却を照合します。',
    ),
    localPreview: label('Check CSV before upload', '送信前にCSVを確認'),
    localNote: label(
      'Checks the file and year on this device. Only Save and compare uploads the file.',
      'この端末でファイルと対象年を確認します。「保存して照合」を押すまでファイルは送信されません。',
    ),
    clearPreview: label('Clear file check', '確認結果をクリア'),
    cancelPreview: label('Cancel file check', '確認を中止'),
    checkingFile: label('Checking statement…', '明細を確認中…'),
    checkPassed: label('CSV format checked', 'CSV形式の確認が完了しました'),
    checkScope: label(
      'Nothing has been saved or compared with the ledger. Check the account and year before saving.',
      '保存や台帳との照合はまだ行っていません。口座と対象年を確認してから保存してください。',
    ),
    checkCounts: {
      sales: label('Individual sales', '個別売却'),
      aggregates: label('Aggregate rows', '集計行'),
      missingBasis: label('Blank basis', '取得原価が空欄'),
      zeroBasis: label('Zero basis', '取得原価がゼロ'),
      unknownCoverage: label('Unknown coverage', '対象区分が不明'),
    },
    checkFailure: {
      file: label(
        'Choose a nonempty CSV up to 1 MiB.',
        '1 MiB以下の空でないCSVを選択してください。',
      ),
      year: label(
        'Enter a statement year from 2025 to 9999.',
        '対象年を2025年から9999年までの整数で入力してください。',
      ),
      encoding: label(
        'Save the statement as a UTF-8 CSV and try again.',
        'UTF-8のCSVとして保存してから、もう一度確認してください。',
      ),
      failed: label(
        'Could not check the file on this device. Choose the file again and retry.',
        'この端末でファイルを確認できませんでした。選び直してから再試行してください。',
      ),
    },
    checkProblem: {
      columns: label(
        'Use the blank template. Include the required columns once and remove extra columns.',
        '空のひな形を使い、必須列を1つずつ指定し、余分な列を削除してください。',
      ),
      row_count: label('Include 1 to 1,000 data rows.', 'データ行を1〜1,000行にしてください。'),
      fields: label(
        'Match the number of fields to the header.',
        '項目数をヘッダーに合わせてください。',
      ),
      invalid_csv_quote: label(
        'Check the placement of double quotes.',
        '二重引用符の位置を確認してください。',
      ),
      unclosed_csv_quote: label('Close the quoted field.', '二重引用符を閉じてください。'),
      duplicate_csv_column: label(
        'Remove the duplicate column.',
        '重複している列を削除してください。',
      ),
      sale_transaction_id: label(
        'Check sale_transaction_id. Use up to 256 characters without control characters.',
        'sale_transaction_id は制御文字を含めず256文字以内にしてください。',
      ),
      kind: label('Set kind to sale or aggregate.', 'kind は sale または aggregate です。'),
      asset: label(
        'Enter an asset identifier of up to 128 characters without control characters.',
        'asset には制御文字を含まない128文字以内の資産IDを入力してください。',
      ),
      quantity: label(
        'Enter a positive decimal for quantity.',
        'quantity は正の数を十進表記で入力してください。',
      ),
      date_sold: label(
        'Check date_sold against the selected year. Use YYYY-MM-DD.',
        'date_sold は対象年内の日付を YYYY-MM-DD 形式で入力してください。',
      ),
      date_acquired: label(
        'Check date_acquired. Use YYYY-MM-DD on or before the sale or year end.',
        'date_acquired は売却日または年末までの日付を YYYY-MM-DD 形式で入力してください。',
      ),
      proceeds_usd: label(
        'Enter proceeds_usd as a decimal without currency symbols.',
        'proceeds_usd は通貨記号なしの十進表記で入力してください。',
      ),
      basis_usd: label(
        'Use a nonnegative decimal for basis_usd or leave it blank if omitted.',
        'basis_usd は0以上の十進表記で入力し、未記載なら空欄にしてください。',
      ),
      coverage: label(
        'Set coverage to covered, noncovered or unknown.',
        'coverage は covered、noncovered、unknown のいずれかです。',
      ),
      basis_reported: label(
        'Set basis_reported to yes, no or blank.',
        'basis_reported は yes、no、または空欄です。',
      ),
    },
    issueCount: (count: number) =>
      label(
        count === 1 ? '1 row needs correction' : count + ' rows need correction',
        count + '行に修正が必要です',
      ),
    issueNote: label(
      'Showing the first problem on up to five rows. Correct the CSV and check again.',
      '各行の最初の問題を最大5行分表示します。CSVを修正し、もう一度確認してください。',
    ),
    issueFile: label('Download all affected lines (CSV)', '修正が必要な全行の番号を保存（CSV）'),
    issueDownloadError: label(
      'Could not download the line numbers. Try again.',
      '行番号を保存できませんでした。再試行してください。',
    ),
    upload: label('Upload statement', '明細をアップロード'),
    file: label('Statement CSV', '明細CSV'),
    format: label(
      'Use one normalized UTF-8 CSV per account and year, up to 1 MiB and 1,000 rows. Omit taxpayer IDs, names and broker account numbers.',
      '口座・年ごとに正規化したUTF-8のCSVを用意してください。上限は1 MiB、1,000行です。納税者番号、氏名、ブローカーの口座番号は含めないでください。',
    ),
    template: label('Download blank CSV', '空のCSVをダウンロード'),
    guide: label('CSV column guide', 'CSVの記入方法'),
    instructions: label(
      'Use sale for an individual sale or aggregate for an aggregate row. Use the ledger asset identifier, exact positive quantity, and YYYY-MM-DD dates. Enter the reported proceeds in USD. Leave an omitted basis blank and enter 0 for reported zero. Coverage accepts covered, noncovered or unknown. The last three columns are optional. For basis_reported use yes, no or blank.',
      '個別売却は sale、集計行は aggregate と記入します。台帳の資産ID、正確な正の数量、YYYY-MM-DD形式の日付、報告された米ドル建ての売却額を入力します。取得原価が未記載なら空欄、ゼロと記載されていれば 0 を入力します。coverage は covered、noncovered、unknown のいずれかです。末尾の3列は任意で、basis_reported は yes、no、または空欄です。',
    ),
    originals: label('Original broker statements', 'ブローカー明細の原本'),
    packageWithOriginals: label(
      'Download accountant ZIP with original broker CSVs',
      'ブローカー明細のCSV原本を含む税理士向けZIPをダウンロード',
    ),
    noSavedChecksum: label(
      'This report has no saved checksum for this upload.',
      'この明細のチェックサムはレポートに保存されていません。',
    ),
    sourceConflict: label(
      'The saved broker evidence is inconsistent.',
      'レポートに保存された明細情報が一致しません。',
    ),
    snapshotId: label('Statement ID', '明細 ID'),
    compareDownload: label(
      'Save and verify both statements offline',
      '両方の明細を保存してオフラインで検証',
    ),
    compareContents: label(
      'This ZIP contains both original CSVs and the complete comparison, including rows outside the current filters. Keep the files private.',
      'ZIPには両方の元のCSVと、絞り込みの対象外も含む比較結果全体が入っています。ファイルは安全に保管してください。',
    ),
    compareZip: label(
      'Download comparison with both originals (ZIP)',
      '比較結果と元の明細2件をダウンロード（ZIP）',
    ),
    compareVerify: label(
      'Save this command separately. Run it from the project root with the downloaded ZIP. If your browser already extracted it, set files to the folder path.',
      'このコマンドを別に保存してください。ZIPを展開せずにプロジェクトのルートで実行できます。ブラウザーが自動で展開した場合は、変数 files に展開先のフォルダーのパスを設定してください。',
    ),
    packageUnavailable: label(
      'Could not verify both statements. Reopen the comparison before downloading.',
      '両方の明細を検証できませんでした。比較画面を開き直してからダウンロードしてください。',
    ),
    verifyStatement: label('Verify this statement offline', 'この明細をオフラインで検証'),
    downloadSnapshot: label(
      'Download normalized statement (JSON)',
      '正規化済みの明細をダウンロード（JSON）',
    ),
    verifyFiles: label(
      'Save the JSON and original CSV in the same folder. From the project root, set files to that folder and run the command.',
      'JSON と元の CSV を同じフォルダーに保存します。プロジェクトのルートで files に保存先を設定し、コマンドを実行してください。',
    ),
    rowsUnavailable: label(
      'Could not verify the statement rows against the original CSV.',
      '元のCSVと明細の各行を照合できませんでした。',
    ),
    snapshotUnavailable: label(
      'Could not verify the selected statement download.',
      '選択した明細のダウンロード内容を確認できませんでした。',
    ),
    downloadSource: label('Download original statement CSV', '取り込んだ明細CSVをダウンロード'),
    compareVersions: label('Compare saved versions', '保存済みの明細を比較'),
    baseline: label('Baseline statement', '比較元の明細'),
    otherVersion: label('Comparison statement', '比較先の明細'),
    chooseVersion: label(
      'Choose a statement from the same account and year.',
      '同じ口座・対象年の明細を選択してください。',
    ),
    noOtherVersion: label(
      'No other statement on this page.',
      'このページには他の明細がありません。',
    ),
    comparisonRule: label(
      'Identical rows count as unchanged, even if reordered. Changed sales are paired only when their transaction ID is unique in each statement. Other differing rows appear separately.',
      '並び順が異なっても同じ内容の行は一致とします。変更された売却は、両方の明細で取引IDが一意の場合に対応付けます。それ以外の差異は別々に表示します。',
    ),
    difference: label('Difference', '差異'),
    allDifferences: label('All differences', 'すべての差異'),
    changedField: label('Changed field in paired sales', '対応する売却で変更された項目'),
    swap: label('Swap statements', '比較元と比較先を入れ替える'),
    showDifferences: label('Show differences', '差異を表示'),
    invalidDifference: label(
      'Unknown difference filter. Clear the filter to see all differences.',
      '差異の条件が無効です。絞り込みを解除してすべての差異を確認してください。',
    ),
    noDifferences: label('No differences match this filter.', '条件に一致する差異はありません。'),
    differenceRange: (first: number, last: number, count: number, total: number) =>
      label(
        `${first === last ? first : first + '–' + last} of ${count} · ${total} ${total === 1 ? 'difference' : 'differences'} in total`,
        `該当${count}件のうち${first === last ? first + '件目' : first + '〜' + last + '件'}（差異全${total}件）`,
      ),
    unchangedRows: label('Unchanged rows', '一致した行数'),
    changedSale: label('Changed sale', '変更された売却'),
    baselineOnly: label('Only in baseline', '比較元のみ'),
    comparisonOnly: label('Only in comparison', '比較先のみ'),
    quantity: label('Quantity', '数量'),
    asset: label('Asset', '資産'),
    kind: label('Row type', '行の種類'),
    saleTransactionId: label('Sale transaction ID', '売却の取引ID'),
    source: label('Statement details', '明細の詳細'),
    coverage: label('Coverage', '対象区分'),
    basisReported: label('Basis reported', '取得原価の報告'),
    yes: label('Yes', 'あり'),
    no: label('No', 'なし'),
    account: label('Ledger account alias', '台帳の口座名'),
    year: label('Statement year', '明細の対象年'),
    save: label('Save and compare', '保存して照合'),
    sample: label('Open sample comparison', 'サンプルの照合結果を見る'),
    demo: label(
      'This shared demo contains a synthetic statement. Connect the API to upload your own CSV.',
      '共有デモでは架空の明細を使用します。ご自身のCSVをアップロードするにはAPIに接続してください。',
    ),
    saved: label('Saved statements', '保存済みの明細'),
    find: label('Find statements', '明細を検索'),
    empty: label('No statements for this account and year.', 'この口座・年の明細はありません。'),
    more: label('Next page', '次のページ'),
    rows: label('Rows', '行数'),
    reviewRows: label('Review statement rows', '明細行の確認'),
    ledgerResult: label('Ledger result', '台帳との照合結果'),
    reason: label('Review reason', '確認が必要な理由'),
    worksheetDetail: label('Review reason or draft box', '確認理由または草案の区分'),
    draftBox: label('Draft Form 8949 box', 'Form 8949 草案の区分'),
    worksheetResult: label('Form 8949 status', 'Form 8949 の状態'),
    allRows: label('All rows', 'すべての行'),
    applyFilters: label('Show rows', '絞り込む'),
    resetFilters: label('Clear filters', '絞り込みを解除'),
    previousRows: label('Previous page', '前のページ'),
    invalidFilter: label(
      'Check the filters and enter a whole source line number or leave it blank.',
      '絞り込み条件を確認し、元の行には正の整数を入力するか空欄にしてください。',
    ),
    noRows: label('No statement rows match these filters.', '条件に一致する明細行はありません。'),
    filterScope: label(
      'Counts cover the whole statement. One row can have several ledger results. Filters leave downloads and unpaired sales unchanged.',
      '件数は明細全体の集計です。1行に複数の照合結果がある場合があります。ダウンロード内容と未照合の売却一覧は絞り込みの対象外です。',
    ),
    rowRange: (first: number, last: number, count: number, total: number) =>
      label(
        `${count === 1 ? '1 match' : 'Showing ' + first + '–' + last + ' of ' + count + ' matches'} · ${total} ${total === 1 ? 'row' : 'rows'} in total`,
        `該当${count}件のうち${first}〜${last}件（明細全${total}件）`,
      ),
    viewDraft: label('View worksheet line', 'ワークシートの行へ'),
    viewOriginal: label('View statement line', '明細行へ'),
    transaction: label('Ledger transaction', '台帳の取引'),
    invalid: label(
      'Enter a ledger alias (1–64 letters, digits, dots, hyphens or underscores) and a statement year of 2025 or later.',
      '台帳の口座名を半角英数字・ピリオド・ハイフン・アンダースコアの1〜64文字で、対象年を2025年以降で入力してください。',
    ),
    chooseFileAgain: label(
      'Choose the CSV file again to retry.',
      '再試行するには、CSVファイルをもう一度選択してください。',
    ),
    badFile: label(
      'Choose a nonempty CSV up to 1 MiB.',
      '1 MiB以下で内容のあるCSVを選択してください。',
    ),
    unavailable: label('Could not load this information.', '情報を読み込めませんでした。'),
    comparison: label('Ledger comparison (USD)', '台帳との照合（米ドル）'),
    failed: label(
      'Comparison unavailable. The saved broker figures are shown below.',
      '照合結果を取得できませんでした。保存済みの明細は以下で確認できます。',
    ),
    line: label('Source line', '元の行'),
    item: label('Reported sale', '明細の売却内容'),
    broker: label('Broker', 'ブローカー'),
    ledger: label('Ledger', '台帳'),
    delta: label('Difference (broker minus ledger)', '差額（ブローカー − 台帳）'),
    status: label('Result', '結果'),
    proceeds: label('Proceeds', '売却額'),
    basis: label('Basis', '取得原価'),
    missing: label('Not supplied', '記載なし'),
    sales: label('Ledger disposal IDs', '台帳の売却ID'),
    saleResult: label('Unpaired sale status', '未照合の売却の状態'),
    invalidSale: label(
      'Choose one unpaired sale status or clear the filter.',
      '未照合の売却の状態を1つ選ぶか、絞り込みを解除してください。',
    ),
    noSales: label('No unpaired sales match this status.', 'この状態の未照合の売却はありません。'),
    unpaired: label(
      'Ledger disposals without a confirmed match on this statement',
      'この明細との対応が確定していない台帳の売却',
    ),
    worksheet: label('Draft Form 8949 worksheet', 'Form 8949 ワークシート（草案）'),
    outOfYear: label(
      'The draft worksheet is available for 2025 statements.',
      '草案ワークシートは2025年の明細に対応しています。',
    ),
    box: label('Box', '区分'),
    adjust: label('Adjustment', '調整額'),
    statementTotals: label('Statement subtotals by box · USD', '明細の区分別小計（米ドル）'),
    statementTotalsNote: label(
      'These subtotals cover the whole statement. Proposed basis corrections are shown separately and still need verification. Rows without draft amounts are excluded.',
      '明細全体の小計です。取得原価の修正案は別に集計しています。内容をご確認ください。草案の金額がない行は含みません。',
    ),
    gain: label('Gain or loss', '損益'),
    acquired: label('Acquired', '取得日'),
    sold: label('Sold', '売却日'),
    description: label('Description', '内容'),
    tolerance: label('USD comparison tolerance', '照合の許容差（米ドル）'),
    settings: label('Calculation settings', '計算設定'),
    missingRow: label(
      'Comparison unavailable for this line',
      'この行の照合結果を取得できませんでした。',
    ),
    statuses: {
      matched: label('Matched', '一致'),
      proceeds_mismatch: label('Proceeds differ', '売却額が不一致'),
      basis_mismatch: label('Basis differs', '取得原価が不一致'),
      basis_missing_noncovered: label('Noncovered basis omitted', '非対象分の取得原価の記載なし'),
      basis_not_provided: label('Basis omitted', '取得原価の記載なし'),
      not_in_engine: label('Missing from ledger', '台帳に該当なし'),
      needs_review: label('Review required', '要確認'),
      aggregate_review: label('Review aggregate', '集計行を確認'),
      engine_issue: label('Ledger issue', '台帳に要確認事項あり'),
      not_on_form: label('Absent from this statement', 'この明細に該当なし'),
      draft: label('Draft', '草案'),
      verify_basis_correction: label('Verify basis correction', '取得原価の修正を確認'),
      unresolved_match: label('Match unresolved', '照合未確定'),
      holding_period: label('Holding period unresolved', '保有期間が未確定'),
      basis_reporting_unknown: label('Basis reporting unknown', '取得原価の報告有無が不明'),
      reported_basis_missing: label(
        'Reported basis amount missing',
        '報告済み取得原価の金額が不明',
      ),
      proceeds_difference: label('Review proceeds difference', '売却額の差異を確認'),
      sale: label('Sale', '売却'),
      aggregate: label('Aggregate', '集計'),
    },
  };
}
