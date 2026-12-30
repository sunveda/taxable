import { formatLocalDate, localDate } from '@svdt/domain';
import type { Issue, Jurisdiction, Method, OverrideAction } from './api-types';

/** UI text in Japanese (default; first launch market) and English. */
export type Lang = 'ja' | 'en';

const correctionReasons = new Map<string, Record<Lang, string>>([
  [
    'currency_mismatch',
    {
      en: 'This amount belongs to a different reporting currency. It was excluded without conversion.',
      ja: 'この金額は別の計算通貨で入力されたため、換算せずに除外しました。',
    },
  ],
  [
    'report_currency_has_no_price',
    {
      en: 'The reporting currency already has a unit price of 1.',
      ja: '計算に使う通貨の単価は常に1です。',
    },
  ],
  [
    'asset_not_in_event',
    {
      en: 'This transaction has no amount to price for the selected asset.',
      ja: 'この取引には、選択した資産の単価を設定できる数量がありません。',
    },
  ],
  [
    'spam_source_changed',
    {
      en: 'The account, time, asset or quantity no longer matches the deposit you reviewed.',
      ja: '口座、日時、資産、数量のいずれかが確認時と異なります。',
    },
  ],
  [
    'spam_return',
    {
      en: 'This deposit includes assets returned from an earlier withdrawal.',
      ja: '以前の出金に対応する資産がこの入金に含まれます。',
    },
  ],
  [
    'spam_transfer',
    {
      en: 'This deposit now belongs to a matched transfer.',
      ja: 'この入金は現在、送金と照合されています。',
    },
  ],
  [
    'spam_value',
    {
      en: 'This deposit has a value, basis, acquisition date or monetary correction.',
      ja: '評価額、取得価額、取得日、または金額の修正がある入金です。',
    },
  ],
  [
    'event_kind_mismatch',
    {
      en: 'This correction applies to a different type of transaction.',
      ja: 'この修正は別の種類の取引に適用するものです。',
    },
  ],
  [
    'invalid_amount',
    {
      en: 'Check that the amount is zero or greater. Enter proceeds only for a sale or payment.',
      ja: '金額は0以上で入力してください。売却・支払額を入力できるのは、売却または支払いの場合のみです。',
    },
  ],
  [
    'invalid_timestamp',
    {
      en: 'Enter a valid acquisition date.',
      ja: '有効な取得日を入力してください。',
    },
  ],
  [
    'acquired_after_receipt',
    {
      en: 'The acquisition date and time must be at or before receipt.',
      ja: '取得日時は資産を受け取った日時以前に設定してください。',
    },
  ],
  [
    'target_not_found',
    {
      en: 'Choose a correction saved for this transaction to undo.',
      ja: 'この取引に保存された修正を選んで取り消してください。',
    },
  ],
  [
    'cannot_revoke_revoke',
    {
      en: 'To restore an undone correction, submit the original correction again.',
      ja: '取り消した修正を再び適用するには、元の修正内容をもう一度入力してください。',
    },
  ],
]);

export function correctionReason(lang: Lang, reason?: string): string {
  const explanation = correctionReasons.get(reason ?? '')?.[lang];
  if (explanation) return explanation;
  const fallback =
    lang === 'ja'
      ? '修正内容を元の取引と照合してください。'
      : 'Check the correction against the original transaction.';
  return reason ? `${fallback} (${reason})` : fallback;
}
type IssueDescription = Pick<Issue, 'kind' | 'message' | 'asset'> &
  Partial<Pick<Issue, 'params' | 'impact' | 'impactKnown'>>;

const ja = {
  brand: 'svdt',
  tagline: '一つひとつの数字を確かめられる、暗号資産の税金計算。',
  nav: {
    overview: '概要',
    import: '取り込み',
    transactions: '取引',
    fixes: '要確認',
    report: 'レポート',
    settings: '設定',
  },
  sharedDemoBanner:
    '公開デモではサンプルデータのみ閲覧できます。ファイルの取り込みや取引の修正はできません。',
  demoBanner:
    'デモモード：サンプルデータで動作しています。取り込んだデータはサーバー再起動で消えます。',
  disclaimer:
    '税制ルールは税理士による確認前の下書きです。本サービスの結果は税務上の助言ではありません。',
  activeWorkspace: '作業中の設定',
  jurisdiction: { jp: '日本', us: '米国' } satisfies Record<Jurisdiction, string>,
  method: {
    TOTAL_AVERAGE: '総平均法',
    MOVING_AVERAGE: '移動平均法',
    FIFO: '先入先出法 (FIFO)',
    HIFO: '高値先出法 (HIFO)',
    LIFO: '後入先出法 (LIFO)',
  } satisfies Record<Method, string>,
  yearLabel: (y: number) => `${y}年分`,
  overview: {
    title: (y: number) => `${y}年分の税額の見通し`,
    jpHeadline: '雑所得（暗号資産）',
    reviewYen: 'レポートで円建ての金額を確認',
    usShort: '短期譲渡益',
    usLong: '長期譲渡益',
    usIncome: '所得（ステーキング等）',
    revenue: '収入金額',
    expenses: '必要経費',
    disposals: '譲渡による所得',
    income: '受取による所得',
    feeExpenses: '経費（手数料）',
    lossNote: '損失は他の所得と相殺できないため、課税対象額は0円になります。',
    uncertainty: '要確認項目の推定影響額',
    impactNote:
      '各項目の変動幅の絶対値が大きい方を合計しています。影響が重なる場合があります。影響額不明の項目は含みません。',
    priorityShare: (n: number, count: number, part: string, total: string, share: string) =>
      `推定できる${count}件のうち、上位${n}件で${part}（合計${total}の${share}%）`,
    covered: (n: number, amount: string) => `全${n}件の推定影響額は合計${amount}です。`,
    reviewTop: (n: number) => `上位${n}件を確認`,

    upTo: (v: string) => `最大 ${v}`,
    unknownCount: (n: number) => `影響額不明 ${n}件`,
    allClear: '要確認の項目はありません。',
    topFixes: '影響の大きい要確認項目',
    seeAll: 'すべて見る',
    data: '現在の取引台帳（全年度）',
    countsUnavailable: '台帳の件数を取得できませんでした。',
    accounts: (n: number) => `取込元の口座 ${n}件`,
    events: (n: number) => `取引 ${n}件`,
    importMore: '取引履歴を取り込む',
    noData: 'まだ取引がありません。取引所の履歴CSVを取り込んでください。',
  },
  importPage: {
    title: '取引履歴の取り込み',
    intro:
      '取引所からダウンロードしたCSVファイルを選んでください。形式は自動で判別します。同じファイルを再度取り込んでも重複しません。',
    file: 'CSVファイル',
    templateGuide: '未対応の取引所のCSVを取り込む',
    downloadTemplate: '標準CSVテンプレートをダウンロード',
    templateId:
      '各取引には、再取り込み時にも同じ値を使う固有の id を付けることをおすすめします。取引に付随する手数料の時価がわかる場合は fee_value と fee_value_currency に入力してください。',
    templateInstructions:
      '見出しはそのままにして、取引を1行ずつ入力し、UTF-8のCSVとして保存してください。timestamp にはタイムゾーン付きの日時を入力します（例 2025-01-02T19:00:00+09:00）。数量は正の数で入力し、type には次のいずれかを指定してください。',
    tradeExample: '入力例：1,000 USDで0.01 BTCを購入し、別途5 USDの手数料を支払った場合',
    exampleAccount:
      'この例では、表にない列は空欄にします。account が空欄の場合は、取り込み時に指定した口座名が使われます。',
    templateTypes: {
      trade:
        '売買・交換。sent_asset と sent_quantity に支払った通貨と数量、received_asset と received_quantity に受け取った通貨と数量を入力します。',
      transfer:
        '自分の口座間の移動。送った通貨と数量を sent_asset と sent_quantity に、移動先の口座名を to_account に入力します。',
      income:
        '報酬などの受取。received_asset と received_quantity を入力します。ステーキング報酬の場合は income_type に staking と入力します。',
      deposit:
        '外部からの入庫。received_asset と received_quantity を入力します。取得原価がわかる場合は cost_basis と cost_basis_currency に入力します。',
      withdrawal: '外部への出庫。sent_asset と sent_quantity を入力します。',
      fee: '手数料のみの取引。fee_asset と fee_quantity を入力します。',
      ignore: '取り込み対象から除外する行。timestamp は必要です。',
    },
    account: '口座名',
    accountHint: '例: bitflyer, coincheck, wallet',
    earlierSelected: '比較用のファイルを選択済み',
    geminiGuide: 'GeminiのExcelファイル（.xlsx）を変換',
    workbookSlot:
      'Geminiの.xlsxファイルは下の「GeminiのExcelファイル（.xlsx）を変換」から選択してください。CSVの選択を解除しました。',
    currentSheetRows: '今回のExcelファイルの行を探す',
    earlierSheetRows: '以前のExcelファイルの行を探す',
    sheetRowsHint:
      '確認結果にあるCSVの開始行番号から検索できます。シートの行番号からの検索にも切り替えられます。空行やセル内の改行により元の行番号と異なることがあります。取り込み前に行番号だけの対応表を保存できます。',
    currentWorksheetRow: '今回のシートの行番号',
    earlierWorksheetRow: '以前のシートの行番号',
    searchFromWorksheet: 'シートの行番号から探す',
    searchFromCsv: 'CSVの行番号から探す',
    noCsvStart: 'このシートの行に対応するデータは変換後のCSVにありません。',
    csvStart: (n: number) => '変換後のCSVでは' + n + '行目から始まります。',
    currentCsvLine: '今回のCSVの開始行番号',
    earlierCsvLine: '以前のCSVの開始行番号',
    sheetRow: (n: number) => '元のシートの行番号は' + n + 'です。',
    noSheetRow: '該当する開始行がありません。CSVの行番号を確認してください。',
    currentSheetDownload: '今回の行番号対応表を保存（CSV）',
    earlierSheetDownload: '以前の行番号対応表を保存（CSV）',
    workbookFile: 'Geminiの取引履歴（Exchange Transaction History）',
    workbookHint:
      'シートが1枚の元のファイルを選ぶと、選択中のCSVが置き換わります。この端末で変換し、取り込み時には変換したCSVだけを送信します。',
    workbookReading: 'この端末でGeminiのCSVを作成しています…',
    workbookReady: (n: number) =>
      'gemini-exchange.csv を作成しました（データ' +
      n +
      '行）。送信前にCSVを確認してください。まだ送信されていません。',
    workbookSize:
      'ファイルまたは展開後のデータが上限を超えています。期間を短くして再度ダウンロードしてください。',
    workbookInvalid:
      'ファイルを読み取れませんでした。元の.xlsxファイルを選ぶか、手動でCSVを作成してください。',
    workbookLayout:
      '元の英語の見出しを含む取引履歴シート1枚を使用してください。手動で変換する場合は日付とIDを確認してください。',
    workbookColumns:
      '未対応の金額または手数料の列に値があります。変換を中止しました。元のファイルで金額と手数料を確認してください。',
    workbookFormula: '数式が含まれています。値のみの元のファイルを選んでください。',
    geminiInstructions:
      '手動で変換する場合は元のファイルを保管し、Exchange Transaction History のシートをUTF-8のCSV形式で保存します。日付はYYYY-MM-DD、UTC時刻はHH:MM:SS.000で表示し、取引IDと数量の桁数を元のファイルと照合してください。手数料の列は削除しないでください。対応するのは一部の現物取引と入出金です。送信前にCSVを確認してください。',
    compareEarlier: '以前のCSVまたはGeminiのExcelファイルと比較',
    earlierFile: '比較専用の以前のファイル（CSVまたはGeminiの.xlsx）',
    earlierHint:
      '同じ口座、同じ形式のファイルを選んでください。送信されるのは今回のファイルだけです。「送信前にCSVを確認」を押すと、この端末内で比較します。',
    removeEarlier: '以前のファイルを外す',
    earlierWorkbookFailed: '以前のExcelファイルを比較できません。',
    workbookMismatch: 'Geminiの.xlsxはGeminiの取引履歴とだけ比較できます。',
    earlierWorkbookConverted:
      '以前のExcelファイルをこの端末で変換しました。行番号、履歴の照合、ファイルの一致判定には変換後のCSVを使用します。',
    samePreparedCsv: '変換後の以前のCSVと今回のCSVはバイト単位で一致します。',
    comparisonTitle: '2つのファイルの取引IDを比較',
    comparisonHint:
      '各IDの最初の候補を比較します。別のIDが付く手数料は別件です。自動IDの行を編集すると、両方に別々の取引として表示されることがあります。台帳との照合は行いません。',
    comparisonStatus: {
      unchanged: '内容が一致',
      changed: '内容が異なる',
      current_only: '今回のみ',
      earlier_only: '以前のみ',
    },
    earlierIssues: (warnings: number, repeats: number, skipped: number) =>
      '以前のファイル · 警告 ' +
      warnings +
      '件 · 重複ID ' +
      repeats +
      '件 · スキップ ' +
      skipped +
      '行',
    feeChangesTitle: '出庫手数料の変更',
    feeChangesHint:
      '同じIDを指定した出庫について、以前のCSVから今回のCSVへの手数料の変更を示します。出庫自体が同じでも手数料が異なる場合があります。手数料と出庫の対応が不明な行は除きます。台帳への反映状況は確認していません。',
    feeChangesLabels: { added: '追加', removed: '削除', changed: '変更' },
    feeChangesDownload: '出庫手数料の変更と行番号をダウンロード',
    timingTitle: '片方のファイルだけにある取引の時期',
    timingHint:
      'もう一方のファイルで各IDの最初の取引を使い、最も早い日時から最も遅い日時までを集計範囲とします。両端を含みます。範囲内でも取引の欠落があるとは限りません。',
    timingLabels: {
      before: '範囲より前',
      within: '範囲内',
      after: '範囲より後',
      unknown: '判定不可',
    },
    timingDownload: '片方だけにある取引の行番号と時期をダウンロード',
    differentIds: (n: number) => 'IDが異なり内容が一致する取引（' + n + '組）',
    differentIdsHint:
      '手数料を含む取引内容が一致します。別々の取引か確認してください。各ファイルの最初の行番号と行数を最大5組まで表示します。行の統合は行いません。',
    differentIdsLines: (
      current: number,
      currentCount: number,
      earlier: number,
      earlierCount: number,
    ) =>
      '今回の行 ' +
      current +
      '（' +
      currentCount +
      '件）・以前の行 ' +
      earlier +
      '（' +
      earlierCount +
      '件）',
    differentIdsDownload: '一致する組をダウンロード',
    earlierIssueDownload: '以前のCSVの警告と重複をダウンロード',
    comparisonConflicts: (count: number) =>
      '同じファイル内で内容が異なる重複IDは' + count + '件です。',
    comparisonSides: ({
      current,
      earlier,
      both,
    }: {
      current: number;
      earlier: number;
      both: number;
    }) =>
      '今回のファイル内のみ（' +
      current +
      '件）・以前のファイル内のみ（' +
      earlier +
      '件）・両方（' +
      both +
      '件）',
    comparisonConflictHint:
      '同じIDの最初の行と後の行で内容が異なります。ファイル間で最初の行が一致する場合もあります。取り込む前に両方のCSVで行番号を確認してください。',
    comparisonConflictDownload: '比較で見つかった重複IDの相違をダウンロード',
    comparisonFields: '変更項目別の件数',
    comparisonFieldsHint:
      '各項目を開くと、該当する行を最大5組表示します。複数の項目が異なるIDは、項目ごとに1件と数えます。',
    comparisonFieldDownload: (field: string) => '「' + field + '」が異なる行をすべてダウンロード',
    comparisonExamples: '内容が異なる行（最大5組）',
    comparisonPair: (current: number | null, earlier: number | null) =>
      '今回の行 ' + (current ?? '不明') + ' ・ 以前の行 ' + (earlier ?? '不明'),
    comparisonDownload: '比較結果をCSVでダウンロード',
    earlierErrors: {
      empty: '以前のCSVが空のため比較できません。',
      tooLarge: '以前のCSVが4MBを超えているため比較できません。',
      unreadable: '比較できません。以前のCSVの書式を確認してください。',
    },
    earlierLine: (line: string) => '比較できません。以前のCSVの' + line + 'を確認してください。',
    earlierMismatch: (detected: string, expected: string) =>
      '比較できません。以前のCSVは「' +
      detected +
      '」形式です。今回と同じ「' +
      expected +
      '」形式のファイルを選んでください。',
    earlierAmbiguous: (matches: string, expected: string) =>
      '比較できません。以前のCSVには複数の形式が一致します（' +
      matches +
      '）。両方とも「' +
      expected +
      '」形式の場合のみ、その形式を指定して再確認してください。',
    earlierHeader: (expected: string, columns: string) =>
      '比較できません。以前のCSVの見出しを確認してください。「' +
      expected +
      '」形式では同じ行に次の列が必要です。' +
      columns,
    checkFile: '送信前にCSVを確認',
    checking: 'この端末でCSVを確認しています…',
    cancelCheck: '確認を中止',
    clearCheck: '確認結果を閉じる',
    localCheck: '確認はこのブラウザ内で行います。「取り込む」を押すまでファイルは送信されません。',
    checkTitle: 'ファイルの確認結果（未保存）',
    exactHeaderHint:
      '列の追加や重複はできません。明細書の種類を確認してください。手数料の列は削除しないでください。',
    currentFileHistory: '今回のCSVの取り込み履歴',
    earlierFileHistory: '以前のCSVの取り込み履歴',
    bothFileHistory: '両方のCSVに共通する取り込み履歴',
    identicalExports:
      '2つのファイルはバイト単位で同一です。異なるファイルを比較する場合は、以前のCSVを選び直してください。',
    earlierOtherOnly:
      '以前のCSVは別の口座または形式の履歴にのみ一致しました。両方のファイルが同じ口座のものか確認してください。',
    earlierMatchNote:
      '以前のCSVを取り込んだときの履歴です。現在も台帳に残っている取引を確認してください。',
    previousFile: (same: number, other: number) =>
      '同じ内容のファイルを取り込んだ履歴があります。同じ口座・形式で' +
      same +
      '件、別の口座または形式で' +
      other +
      '件です。',
    reimportNote:
      '以前の取り込みで保存された取引を確認してください。再取り込みで取引が上書きされることがあります。',
    previousFileLink: '同じ口座・形式で一致した最新の取り込みの現在の取引を見る（新しいタブ）',
    sameReceipts: '同じ口座・形式の取り込み',
    otherReceipts: '別の口座または形式の取り込み',
    receiptNote: '件数は取り込み時点のものです。注意事項と取引は新しいタブで開きます。',
    pairConflictSummary: '出金と手数料のどちらのIDが重複していますか？',
    pairConflictHint:
      '最初の5件を表示します。IDが最初に使われた行も、取り込まれない場合があります。別の口座との重複は送信時に確認します。',
    unknownPairLine: '行番号不明',
    firstWithdrawalId: (n: number | null) =>
      n === null ? '出金IDが重複（初出の行番号不明）' : `出金IDの初出は${n}行目`,
    firstFeeId: (n: number | null) =>
      n === null ? '手数料IDが重複（初出の行番号不明）' : `手数料IDの初出は${n}行目`,
    downloadPairConflicts: '重複で取り込めない出金の行番号をすべて保存（CSV）',
    noFileMatch:
      '読み込んだ履歴にバイト単位で一致するファイルはありません。取引が重複する場合はあります。',
    uncheckedFiles: (count: number) => '照合できなかった履歴が' + count + '件あります。',
    fileCheckUnavailable: '以前のファイルと照合できませんでした。このCSVの確認結果を表示します。',
    checkErrors: {
      invalidQuote: '引用符は項目全体を囲み、項目内の引用符は二重にしてください。',
      unclosedQuote: '閉じていない引用符を修正して、もう一度確認してください。',
      duplicateColumn: '重複している列名を修正して、もう一度確認してください。',
      ambiguousFormat: '複数の形式に一致します。形式を選んでもう一度確認してください。',
    },
    previewEvents: (n: number) => `取引候補 ${n}件`,
    repeatedIds: (n: number) => `同じファイル内で取引IDが重複している候補が${n}件あります。`,
    unmatchedStaking: (n: number) =>
      '今回のCSV · 現物側と照合できなかったKrakenの振替（' + n + '件）',
    earlierUnmatchedStaking: (n: number) =>
      '前回のCSV · 現物側と照合できなかったKrakenの振替（' + n + '件）',
    unmatchedStakingHint:
      '次の行は内部振替として取り込みから除外されました。現物側の入出金が同じCSVに含まれているか確認してください。先頭5件を表示します。全件の行番号、振替方向、理由コードはCSVで確認できます。',
    unmatchedLine: (line: number, direction: 'stake' | 'unstake') =>
      line + '行目 · ' + (direction === 'stake' ? 'ステーキング' : 'ステーキング解除'),
    unmatchedReason: {
      no_spot: '同じ資産で、振替方向に対応する現物側の入出金がありません。',
      time: '現物側の入出金はありますが、時刻の順序が逆か、14日を超えています。',
      quantity: '該当期間内に、数量の差が2%以内の行がありません。',
      already_paired: '条件を満たす現物側の行は、すべて別の振替と照合済みです。',
    },
    unmatchedDownload: '今回の未照合の振替をダウンロード（CSV）',
    earlierUnmatchedDownload: '前回の未照合の振替をダウンロード（CSV）',
    stakingPairs: (n: number) => '今回のCSV · Krakenのステーキング振替（' + n + '件）',
    earlierStakingPairs: (n: number) => '前回のCSV · Krakenのステーキング振替（' + n + '件）',
    stakingHint:
      'Kraken内の振替と推定し、取り込みから除外した行です。取り込む前に元の明細と照合してください。ここには最大5件を表示します。CSVには全件の振替方向と行番号のみが含まれます。',
    stakePair: (spot: number, staking: number) =>
      '現物 ' + spot + '行目 → ステーキング ' + staking + '行目',
    unstakePair: (staking: number, spot: number) =>
      'ステーキング ' + staking + '行目 → 現物 ' + spot + '行目',
    stakingDownload: '今回のステーキング振替をダウンロード（CSV）',
    earlierStakingDownload: '前回のステーキング振替をダウンロード（CSV）',
    generatedIds: (n: number) => 'IDが自動生成される行は' + n + '件です。',
    normalizedRows: (n: number) =>
      'セルの内容は異なりますが、取引内容が一致する行は' + n + '件です。',
    normalizedHint:
      'IDがない行どうしを手数料も含めて比較しました。数量の表記などが異なる場合があります。別々の取引か確認してください。先頭5組まで表示します。',
    normalizedDownload: '表記が異なる一致行をダウンロード（CSV）',
    identifiedRows: (n: number) => '入力済みのIDがある取引と一致する行は' + n + '件です。',
    identifiedHint:
      '手数料を含む取引内容が一致します。別々の取引か確認してください。先頭5組まで表示します。',
    identifiedPair: (line: number, supplied: number) =>
      '自動IDの行 ' + line + ' ・ 入力済みIDの行 ' + supplied,
    identifiedDownload: 'IDの有無が異なる一致行をダウンロード（CSV）',
    generatedHint:
      '行の内容を変更すると、別の取引として取り込まれる場合があります。訂正には元の取引と同じ固定IDを使ってください。',
    generatedRepeats: (n: number) =>
      '同じ内容の先行行がある行は' +
      n +
      '件です。それぞれ別の取引候補です。先頭5組まで表示します。',
    generatedDownload: 'IDが自動生成される行番号をダウンロード（CSV）',
    blockedPairsPreview: (n: number) =>
      `IDが重複している出金が${n}件あります。出金と同じ行の手数料はまとめて取り込まれません。元の行を確認してください。`,
    skippedWithdrawalPairs: (n: number) =>
      `出金または手数料のIDが重複したため、出金と手数料を合わせて${n}組スキップしました。`,
    checkedClean: '読み取り時の警告はありません。',
    repeatHint:
      '同じIDでは最初の取引候補だけが取り込み対象です。各グループの先頭5件まで表示します。複数行の取引は最初の参照行を示します。',
    repeatPair: (line: number | null, first: number | null) =>
      `重複行 ${line ?? '不明'} ・ 最初の行 ${first ?? '不明'}`,
    differingRepeats: (n: number) => `最初の候補と取引内容が異なる重複候補が${n}件あります。`,
    matchingRepeats: (n: number) => `最初の候補と取引内容が一致する重複候補は${n}件です。`,
    reviewRepeats: '取り込む前に元のCSVで両方の行を確認してください。',
    changedFields: '異なる項目を確認',
    changedFieldsHint:
      '同じ候補が複数の項目に含まれる場合があります。項目ごとに最大5件の行番号を表示します。',
    differenceNames: {
      timestamp: '取引日時',
      kind: '取引の種類',
      incomeType: '収入の種類',
      account: '口座',
      asset: '資産',
      quantity: '数量',
      fee: '手数料',
      costBasis: '取得原価',
      acquiredAt: '取得日時',
      sent: '送付の有無',
      received: '受取の有無',
      sentAsset: '送付資産',
      sentQuantity: '送付数量',
      sentValue: '送付時の評価額・通貨',
      receivedAsset: '受取資産',
      receivedQuantity: '受取数量',
      receivedValue: '受取時の評価額・通貨',
      other: 'その他の項目',
    },
    downloadConflicts: '内容が異なる行の番号を保存（CSV）',
    downloadPreviewType: (label: string) => `「${label}」の全件をダウンロード（CSV）`,
    downloadIssues: '警告と重複の全件をダウンロード（CSV）',
    issueContents: '種類と行番号だけを保存します。口座名、取引ID、元の値は含まれません。',
    issueDownloadError: 'ダウンロードを開始できませんでした。もう一度お試しください。',
    unitConflicts: (rows: number) => `単位が一致しない行が${rows}件あります`,
    unitConflictHint:
      '元のファイルで、数値の末尾の単位と資産・通貨の列を照合してください。先頭の5件まで表示します。CSVには元の行番号と変換先の列名だけが含まれます。',
    unitConflictDownload: '単位が一致しない列の一覧をダウンロード（CSV）',
    repeatChanges: (names: string) => '異なる項目　' + names,
    repeatUnchanged: '取引内容が一致しています。',
    downloadRepeatDetails: 'すべての重複行と異なる項目を保存（CSV）',
    traceRepeatTitle: '行番号で取引IDの重複を検索',
    traceRepeatHint:
      '元のCSVで最初の候補または重複した候補の開始行を入力してください。取引と手数料は別々に数えます。',
    traceRepeatAll: 'すべての重複',
    traceRepeatDiffering: '内容が異なる重複のみ',
    traceRepeatChecking: '重複を確認しています…',
    traceRepeatFailed: '重複一覧を読み取れませんでした。もう一度お試しください。',
    traceRepeatNone: 'この行番号に該当する重複はありません。',
    traceRepeatRange: (first: number, last: number, total: number) =>
      '全' + total + '件中' + first + '〜' + last + '件',
    findPreviewWarnings: '行番号で注意事項を検索',
    findPreviewHint:
      '元のCSVでレコードが始まる行を入力してください。表示例以外も検索できます。取引IDの重複は対象外です。',
    findPreviewLine: '注意事項を検索',
    findPreviewFile: 'ファイル全体の注意事項',
    invalidPreviewLine: '先頭に0を付けず、1〜9桁の行番号を入力してください。',
    checkingPreviewLine: '注意事項を検索中…',
    failedPreviewLine: '注意事項を読み取れませんでした。もう一度お試しください。',
    emptyPreviewLine: '該当する注意事項はありません。',
    exampleLines: '警告の種類ごとに、該当する行を最大5件表示します。',
    checkLimit:
      '台帳との照合は取り込み時に行うため、実際に保存される取引数は変わる場合があります。',
    format: '形式',
    auto: '自動判別',
    unverified: '未検証',
    submit: '取り込む',
    submitting: '取り込み中…',
    result: '取り込み結果',
    rows: (n: number) => `${n}行`,
    parsedRows: (n: number) => `読み取り済み ${n}行`,
    savedTransactions: (n: number) => `台帳に保存した取引 ${n}件`,
    skipped: (n: number) => `読み取り時にスキップ ${n}行`,
    supersededWithdrawalFees: (n: number) =>
      `この訂正により、以前の出金手数料${n}件が現在の台帳から除かれました。`,
    conflictingIds: (first: number, last: number, total: number) =>
      `台帳の取引ID（全${total}件中${first}〜${last}件）`,
    conflicts: (n: number) => `ファイル内または別の口座とのID重複 ${n}件`,
    warnings: '注意が必要な行',
    accountTransactions: (account: string) => `「${account}」の取引を見る`,
    allAtLine: (n: number) => `${n}行目の保存済みの注意事項をすべて確認（新しいタブ）`,
    previousEntry: (id: string) => `過去の台帳記録を確認（${id}）`,
    onlyEarlierEntryWarnings: (n: number) => `過去の台帳記録にリンクする注意事項のみ表示（${n}件）`,
    openSavedWarning: (line: number | null) =>
      line === null
        ? '保存済みのファイル全体の注意事項を開く（新しいタブ）'
        : `保存済みの${line}行目の注意事項を開く（新しいタブ）`,
    savedWarnings: (count: number) => `注意事項 ${count}件（新しいタブ）`,
    noWarnings: 'この取り込みには注意事項がありません。',
    warningType: '注意事項の種類',
    warningLine: 'CSVの行番号',
    warningLineHelp:
      'レコードの開始行を入力してください。空欄なら全行が対象です。種類別の件数は取り込み全体の集計です。',
    clearWarningFilters: '絞り込みを解除',
    noMatchingLine: 'この行には条件に一致する注意事項がありません。',
    allWarningTypes: 'すべての種類',
    warningTypeCount: (label: string, count: number) => `${label}（${count}件）`,
    applyWarningFilter: '適用',
    warningPage: (last: number) => `ページ（1～${last}）`,
    goToWarningPage: '移動',
    noMatchingWarnings: 'この種類の注意事項はありません。',
    unsupportedWarningFilter: 'このAPIでは絞り込みの結果を確認できません。条件を解除してください。',
    warningTypeNames: {
      unknown_type: '不明な取引種別',
      unsupported_type: '未対応の取引種別',
      invalid_number: '無効な数値',
      invalid_timestamp: '無効な日時',
      unrecognized_row: '認識できない行',
      assumption: '仮定を使用',
    },
    previousWarnings: '前の注意事項',
    nextWarnings: '次の注意事項',
    warningRange: (first: number, last: number, total: number) =>
      `全${total}件中 ${first}〜${last}件`,
    line: (n: number | null) => (n === null ? 'ファイル全体' : `${n}行目`),
    history: '取り込み履歴',
    downloadWarningCsv: '該当する注意事項を全件保存（CSV）',
    warningCsvDetails: 'CSVには注意事項のコードと元ファイルの行番号のみが含まれます。',
    downloadWarningPage: 'このページの注意事項をダウンロード（JSON）',
    downloadMatchingImports: '該当する取り込み履歴をすべてダウンロード（JSON）',
    historyPages: '取り込み履歴のページ',
    previousPage: '前のページ',
    nextPage: '次のページ',
    historyRange: (start: number, end: number, matches: number, total: number) =>
      `全${total}件のうち該当${matches}件中、${start}〜${end}件目を表示`,
    historyAccount: '履歴の口座',
    historySearch: 'ファイル名・取り込みID・形式で検索',
    historyId: '取り込みID',
    allAccounts: 'すべての口座',
    noWritesFilter: '台帳に保存した取引が0件の取り込みのみ',
    conflictFilter: 'IDの重複が記録された取り込みのみ',
    conflictTotal: 'IDの重複',
    downloadRecordedConflicts: 'IDの重複箇所を保存（CSV）',
    conflictGuide:
      '取り込んだCSVの行番号を確認できます。repeated_id はファイル内の重複、other_account は別の口座で使用中のIDです。',
    skippedPairTotal: 'スキップした出金と手数料の組数',
    removedFeeTotal: '訂正で削除した出金手数料',
    warningFilter: '警告のある取り込みのみ',
    matchingImports: (count: number, total: number) => `全${total}件中${count}件を表示`,
    clearFilters: '絞り込みを解除',
    historyDate: '取り込み日時',
    historyRows: '読み取り済み行数',
    importTransactions: 'この取り込みの現在の取引を見る',
    historySaved: '台帳に保存した取引数',
    writeCountUnknown: '記録なし',
    historyWarnings: '警告件数',
    historyUnavailable: '取り込み履歴を読み込めませんでした。',
    savedWarningsUnavailable: 'この取り込みの注意事項を読み込めませんでした。',
    retryWarnings: '注意事項を再読み込み',
    reloadingWarnings: '注意事項を読み込み中…',
    retryHistory: '履歴を再読み込み',
    reloadingHistory: '履歴を読み込み中…',
    noHistory: 'まだ取り込みはありません。',
    requiredHeader: (name: string, columns: readonly string[]) =>
      `${name} の見出し行には、次の列名がすべて必要です。CSVの見出しと選択した形式を確認してください。必須の列名：${columns.join('、')}`,
    unverifiedNote:
      'この形式は実際のエクスポートでの検証前です。結果を取引所の記録と照らし合わせてください。',
    errors: {
      readOnly: '公開デモではファイルを取り込めません。',
      checkFailed: 'このブラウザではファイルを確認できませんでした。ファイルは送信されていません。',
      noFile: 'ファイルを選んでください。',
      badAccount: '口座名は英数字・ドット・ハイフン・下線（64文字以内）で入力してください。',
      tooLarge: 'ファイルが大きすぎます（4MBまで）。',
      invalidQuote:
        '引用符の位置が正しくありません。項目全体を引用符で囲み、項目内の引用符は二重にしてから、もう一度取り込んでください。',
      unclosedQuote: '引用符が閉じていません。CSVを修正してから、もう一度取り込んでください。',
      duplicateColumn: '同じ列名が複数あります。重複する列を整理して、もう一度取り込んでください。',
      ambiguousFormat:
        '見出しが複数の形式に一致します。取り込みたい形式を一覧から選び、同じファイルをもう一度取り込んでください。',
      unknownFormat:
        '対応していない形式です。下のテンプレートに取引を入力し、自動判別でもう一度確認してください。',
      generic: '取り込みに失敗しました。',
    },
  },
  tx: {
    sourceAccount: '取込元の口座',
    assetId: '資産ID',
    assetExample: '例：BTC または fiat:JPY',
    throughYear: (year: string, zone: string) => `${year}年12月31日まで（${zone}）`,
    yearOnly: (year: string, zone: string) => year + '年のみ（' + zone + '）',
    yearRange: (first: string, last: string, zone: string) =>
      (first === last ? first + '年のみ' : first + '年〜' + last + '年') + '（' + zone + '）',
    chooseYears: '期間を年単位で指定',
    startYear: '開始年',
    endYear: '終了年',
    applyYears: '期間を適用',
    reversedYears: (first: string, last: string) =>
      '開始年（' + first + '年）が終了年（' + last + '年）より後になっています。',
    swapYears: '開始年と終了年を入れ替えて表示',
    rangeHint: (zone: string) =>
      zone + ' の開始年の1月1日から終了年の12月31日までの取引を表示します。計算には影響しません。',
    rangeUnavailable: 'このサーバーでは、年の範囲を指定できません。',
    showAllYears: '全期間を表示',
    yearUnavailable: 'このサーバーでは、年末までの絞り込みはまだ利用できません。',
    currentImport: '取り込みID',
    importChanges:
      '現在この取り込みに紐づく取引のみを表示します。再取り込みで置き換えられた取引は含まれません。',
    importUnavailable: 'このサーバーでは、取り込み別の絞り込みはまだ利用できません。',
    assetUnavailable: 'このサーバーでは、資産別の絞り込みはまだ利用できません。',
    assetHistory: (id: string, wallet?: string) =>
      wallet ? `「${wallet}」の${id}の取引を確認` : `${id}の取引を確認`,
    wallet: '取引ウォレット',
    walletHistory: (wallet: string) => `「${wallet}」の取引を確認`,
    schema: 'JSONスキーマ',
    exportAll: '全期間の取引履歴を保存',
    exportMatching: '絞り込んだ取引を保存',
    exportOne: 'この取引を保存',
    oneJson: 'この取引（JSON）',
    oneCsv: 'この取引（CSV）',
    matchingJson: '該当する取引（JSON）',
    matchingCsv: '該当する取引（CSV）',
    downloadJson: '全取引（JSON）',
    downloadCsv: '全取引（CSV）',
    title: '取引一覧',
    allKinds: 'すべての種類',
    trade: '売買・交換',
    filter: '絞り込む',
    clearFilters: '条件を解除',
    matchCount: (shown: number, total: number) =>
      `条件に一致する取引 ${total}件のうち、このページに${shown}件を表示しています。`,
    noMatches: 'このページに条件に一致する取引はありません。',
    backToResults: '絞り込み結果に戻る',
    date: '日時',
    account: '口座',
    type: '種類',
    detail: '内容',
    source: '取込元',
    relatedLines: (year: number) => `この取引に関連する${year}年分のレポート明細を見る`,
    relatedFixes: (year: number) => `この取引の${year}年分の確認項目と修正履歴を見る`,
    all: 'すべての取引',
    missing: '取込元の取引が見つかりませんでした。',
    sourceLines: (lines: string) => `${lines} 行目`,
    originalRows: '元のCSV行',
    coinbaseDuplicateColumns: (columns: string) =>
      `CoinbaseのCSVに重複する列名（${columns}）があります。各列の値をCoinbaseの元の記録と照合してください。`,
    coinbaseUnitConflict: (
      line: number,
      field: string,
      unit: string,
      reference: string,
      expected: string,
    ) =>
      `CSVの${line}行目では、${field} の単位は ${unit}、${reference} の記載は ${expected} です。Coinbaseの元の記録で単位を確認してください。`,
    coinbaseMissingValuationCurrency: (line: number) =>
      `CSVの${line}行目には小計または単価がありますが、価格の通貨が未記入です。Coinbaseの元の記録で通貨を確認してください。`,
    coinbaseConversionReview: (line: number) =>
      `CSVの${line}行目のメモから、交換した資産と数量を特定できません。台帳の取引をCoinbaseの元の記録と照合してください。`,
    ambiguousIncrease: (line: number) =>
      `CSVの${line}行目には増加数量の列が複数あり、負の値が含まれています。元の明細の各列と手数料を確認してください。`,
    negativeIncrease: (line: number) =>
      `CSVの${line}行目の増加数量が負の値です。正の入金として記録されていないか、手数料とあわせて確認してください。`,
    assetLockAmbiguous: (line: number) =>
      `CSVの${line}行目には備考欄が複数あり、アセットロックの記載があります。移転や手数料を分類する前に、bitFlyerの元の記録と照合してください。`,
    assetLockReview: (line: number) =>
      `CSVの${line}行目はbitFlyerのアセットロックによる移転です。この台帳の分類と手数料を確認してください。`,
    csvLine: '行番号',
    csvColumn: (n: number) => `列 ${n}`,
    extraValues: (line: number, column: number) =>
      `CSVの${line}行目の${column}列目に、見出しの範囲を超えた値があります。列名の抜けや引用符で囲まれていないカンマがないか確認し、数量と手数料を元の明細と照合してください。`,
    sourceUnavailable: 'この取引に対応する元のCSV行を表示できません。',
    pagination: '取引一覧のページ切り替え',
    firstPage: '最初のページに戻る',
    invalidPage: 'この取引一覧ページへのリンクは無効です。',
    pageEmpty: 'このページに表示する取引はありません。',
    more: 'さらに表示',
    empty: '取引がありません。',
    kinds: {
      buy: '購入',
      sell: '売却',
      swap: '交換',
      transfer: '口座間の移動',
      income: '受取',
      fee: '手数料',
      external_deposit: '外部からの入庫',
      external_withdrawal: '外部への出庫',
    },
    fee: '手数料',
  },
  fixes: {
    title: '要確認の項目',
    intro:
      '税額への影響が大きい順に並んでいます。上から解決すると、数字の確からしさが早く上がります。',
    impact: '影響額',
    sourceOnly: '振替の照合情報を取得できないため、この取引の修正履歴のみを表示します。',
    sourceScope: 'この取引の確認項目と修正履歴',
    reviewPair: 'この組み合わせを確認',
    reviewMatches: '現在の振替を確認',
    separateMovements: '出金と入金は別々の取引ですか？',
    separateHint: (currency: string) =>
      `分かる内容だけを入力してください。どちらかを保存すると、${currency}の計算ではこの組み合わせが解除されます。もう一方の取引は別の取引と組み合わされる場合があります。修正履歴から取り消せます。`,
    separateSpend: '出金分を売却・支払いに使った',
    spendScope: (currency: string) =>
      `金額を入力すると、${currency}の計算にのみ反映されます。空欄の場合はUSD・JPY両方の計算で売却・支払いとして扱い、時価があれば使用します。0は金額の指定として扱います。`,
    separateDeposit: '入金分の取得価額が分かっている',
    saveBasis: '入金の取得価額を保存',
    matchChanged: '計算結果または振替の組み合わせが変わりました。修正は保存されていません。',
    matchUnavailable: '振替を確認できなかったため、保存していません。もう一度お試しください。',
    transferScope: 'この振替の確認項目と修正履歴',
    scopeHint: (year: number) =>
      `確認項目は${year}年分の計算結果です。修正履歴には関連する取引のすべての修正が含まれます。`,
    wholeQueue: 'すべての確認項目と修正履歴を表示',
    noSourceIssues: '今回の計算結果に、選択した取引に関連する確認項目はありません。',
    noSourceOverrides: '選択した取引に関連する修正はありません。',
    sourceTypeCounts: '種類別・資産別の件数は、選択した取引に関連する絞り込み前の項目数です。',
    issueYear: '確認項目の年分',
    allYears: 'すべての年分',
    clearYear: '年分の絞り込みを解除',
    yearHint: (year: number) =>
      `年別の件数は絞り込み前のものです。過去の年分を選んでも、${year}年分の計算と修正履歴は変わりません。`,
    issueType: '確認項目の種類',
    allTypes: 'すべての種類',
    byAsset: '資産別の確認項目',
    allAssets: 'すべての資産',
    noAsset: '資産の指定なし',
    byWallet: 'ウォレット別の残高不足',
    balanceWallet: '残高不足のウォレット',
    noWallet: 'ウォレットの記録なし',
    walletHint:
      'ウォレット別の件数は絞り込み前の残高不足のみを対象とします。全口座で合算した取得価額の不足など、ウォレットが記録されていない項目もあります。',
    typeCounts: '種類別・資産別の件数は、絞り込み前の全項目を対象にしています。',
    allImpacts: 'すべての影響額',
    amountImpact: '影響額あり',
    topImpact: '推定影響額の上位10件',
    targetImpact: '推定影響額の90%以上',
    reviewTarget: '推定影響額の合計が90%に達するまで上位から表示',
    allEstimates: (n: number) => `推定額のある全${n}件を表示`,
    reviewOnly: '確認のみ',
    allIssues: 'すべての項目',
    withSuggestion: '提案あり',
    withoutSuggestion: '提案なし',
    noMatches: '条件に一致する項目はありません。',
    range: (first: number, last: number, count: number, total: number, _scoped = false) =>
      `全${total}件中、該当${count}件のうち${first}〜${last}件を表示`,
    previous: '前の項目',
    next: '次の項目',
    unknown: '影響額不明',
    review: '確認のみ',
    suggested: 'おすすめの解決方法',
    confidence: (c: number) => `確からしさ ${Math.round(c * 100)}%`,
    apply: 'この内容で解決',
    orManual: 'または自分で入力',
    unitPrice: '単価（1単位あたり）',
    costBasis: '取得価額（合計）',
    quotedAt: '参考価格の日時',
    quoteSource: '価格の出典',
    fxQuoteSource: '換算に使った為替レートの出典',
    acquiredAt: '取得日（任意）',
    acquiredAtRequired: '取得日（必須）',
    receivedOn: (day: string, zone: string) => `受取日 ${day}（${zone}）以前`,
    currencyChanged:
      '計算通貨が変更されています。最新の要確認画面で通貨を確認し、入力し直してください。',
    wrongCurrency:
      '金額の通貨記号が計算通貨と一致しません。表示された通貨で金額を入力してください。',
    acquiredAfterReceipt: '取得日には受取日以前の日付を入力してください。',
    receiptUnavailable: '受取日を確認できなかったため、保存していません。もう一度お試しください。',
    proceeds: '売却・支払額（任意）',
    save: '保存',
    ownWallet: '自分のウォレットへの移動',
    spent: '売却・支払いに使った',
    importHistory: '不足している取引履歴を取り込む',
    event: '対象の取引',
    resolved: '修正履歴',
    showSpam: (count: number) => 'スパムの指定履歴を確認（' + count + '件）',
    showAllCorrections: '選択範囲のすべての修正を表示',
    spamScope: '過去の指定と取り消しの記録を含みます。適用中のスパム指定だけが入金を除外します。',
    spamOutcomes: '計算結果別のスパム指定',
    decision: {
      all: 'すべての指定',
      applied: '今回の計算に適用',
      inactive: '適用対象外',
      unknown: '状態を確認できません',
    },
    noMatchingSpam: '選択範囲にこの状態のスパム指定はありません。',
    noSpam: '選択範囲にスパムの指定履歴はありません。',
    originalCorrection: '取り消し前の修正',
    statusUnavailable: '適用状況を確認できません',
    matchedSourceCorrection: (id: string) =>
      `${id} は振替の一部として計算されるため、この取引単独に対する修正は適用されていません。`,
    status: {
      applied: '適用中',
      superseded: '新しい修正で置き換え',
      revoked: '取り消し済み',
      event_not_found: '対象の取引が見つかりません',
      not_applicable: '適用できません',
    } as Record<string, string>,
    invalidNote: 'メモは2,000文字以内のテキストで入力してください。',
    invalidAmount:
      '金額は 1234.56 のように入力してください。整数部は 1,234.56 のように3桁ごとに区切れます。',
    readOnly: '公開デモでは取引を修正できません。',
    invalidCorrection: '修正内容を確認して、もう一度送信してください。',
    targetUnavailable:
      '台帳が更新され、対象の取引または振替の組み合わせが見つかりません。修正は保存されていません。',
    openCurrentQueue: '最新の要確認項目を開く',
    note: '修正メモ',
    noteSharing: 'このメモはダウンロードしたレポートに含まれます。',
    addNote: 'メモを追加（任意）',
    historyUnavailable: '修正履歴を読み込めませんでした。',
    noOverrides: 'まだ修正はありません。',
    empty: '要確認の項目はありません。',
    spamConflict:
      '入金内容が変更されたか、修正済み、または送金と照合済みです。最新の台帳を確認してください。',
    spamTitle: '心当たりのない入金ですか？',
    spamHelp:
      'スパムと確認できた入金だけを除外してください。米国・日本両方の計算で評価と保有残高の対象外になります。元の記録は台帳に残り、修正履歴から取り消せます。',
    spamConfirm: (quantity: string, asset: string, account: string) =>
      `${account} で受け取った ${quantity} ${asset} がスパムであることを確認しました。`,
    spamSave: 'スパムとして除外',
    undo: '取り消す',
    action(a: OverrideAction, reportCurrency: string, timeZone: string): string {
      const currency =
        a.type === 'revoke' || a.type === 'mark_spam'
          ? ''
          : (a.currency ?? `${reportCurrency}（元の通貨は未記録）`.trim());
      switch (a.type) {
        case 'mark_spam':
          return `${a.accountId} の入金 ${a.quantity} ${a.asset} をスパムとして指定`;
        case 'set_unit_price':
          return `${a.asset} の単価を ${a.unitPrice} ${currency} に設定`;
        case 'set_cost_basis':
          return `取得価額を ${a.costBasis} ${currency} に設定${a.acquiredAt ? `（取得日 ${formatLocalDate(localDate(a.acquiredAt, timeZone))}）` : ''}`;
        case 'classify_withdrawal':
          return a.as === 'own_wallet'
            ? '自分のウォレットへの移動として確定'
            : `売却・支払いとして確定${a.proceeds ? `（${a.proceeds} ${currency}）` : ''}`;
        case 'revoke':
          return '以前の修正を取り消し';
      }
    },
  },
  report: {
    title: (y: number) => `${y}年分 レポート`,
    download: '計算レポートを保存（JSON）',
    reportId: 'レポートID',
    figures: '保存した数値と根拠',
    partTotals: 'Form 8949 区分別合計',
    yenPrint: {
      title: '暗号資産の雑所得明細（確認用）',
      scope:
        '確認用の草案です。申告には使用できません。収入金額と必要経費の合計は、それぞれ円未満を切り捨ててから差し引いています。',
      before: '端数処理前の合計',
      whole: '円未満切り捨て後',
      difference: '収入金額から必要経費を差し引いた金額',
      taxable: '課税対象額',
      unavailable: '保存済みの円建ての金額と集計結果を確認できませんでした。',
    },
    printLedger: {
      title: 'Form 8949 の台帳明細（確認用）',
      print: '印刷・PDFに保存',
      scope:
        '確認用の草案です。申告には使用できません。取引業者の区分や取得費の修正案は含みません。',
      issues: '保存時の要確認項目数',
      total: '区分の合計',
      draft: '確認用 · Form 8949',
      compare: '保有期間別の損益比較',
      explain:
        '台帳では明細ごとに売却額と取得費を丸めます。差額は、台帳の損益合計から丸め前の損益を引いた金額です。',
      differences: '差額のある明細',
      noDifferences: '明細ごとの差額はありません。',
      unmatchedDifferences:
        '各明細の差額の合計が区分の差額と一致しないため、内訳を表示できません。',
      byMagnitude:
        '差額の絶対値が大きい順に、丸め前の損益 → 台帳の損益を表示します。明細を選ぶと台帳の損益に移動します。',
      before: '丸め前の損益',
      after: '台帳の損益',
      difference: '差額',
      noComparison:
        '丸め前の損益を両区分とも保存済みの処分記録と照合できなかったため、台帳の合計のみを表示しています。',
      unavailable: '保存済みの米国の台帳明細と区分別合計を確認できませんでした。',
    },
    incomeCategory: {
      staking: 'ステーキング',
      mining: 'マイニング',
      airdrop: 'エアドロップ',
      interest: '利息',
      hard_fork: 'ハードフォーク',
      other: 'その他',
    },
    usOrdinaryIncome: '米国の通常所得（丸め前）',
    savedReportedIncome: '保存時の報告額（丸め後）',
    taxableReceiptsByCategory: '種類別の課税対象受取額',
    taxableReceiptsTotal: '課税対象の受取合計',
    savedDisposalTotals: '譲渡明細の合計',
    shortTerm: '短期譲渡の合計（丸め前）',
    longTerm: '長期譲渡の合計（丸め前）',
    savedExpenseTotal: '経費合計',
    sumOfLines: '保存された明細の合計',
    totalMismatch: '保存された合計と明細の合計が一致しません。',
    contributorRange: (start: number, end: number, total: number) =>
      `全${total}件中${start}〜${end}件`,
    firstContributors: '最初の明細ページへ',
    lastContributors: '最後の明細ページへ',
    contributingLines: (count: number) => `合計の算出に使った明細（${count}件）`,
    figuresUnavailable: 'この数値の根拠を読み込めませんでした。',
    noFigures: 'この区分には明細がありません。',
    backToWorksheet: '確認用明細に戻る',
    backToFigures: '保存した数値の一覧に戻る',
    backToTotal: '合計の明細に戻る',
    previousRows: '前の明細',
    nextRows: '次の明細',
    savedRow: '保存された明細',
    savedSource: '保存時のCSV行',
    correctionSourceRole: {
      direct: '直接修正した取引',
      withdrawal: '振替の出金',
      deposit: '振替の入金',
    },
    sourceTransaction: '根拠となる取引',
    downloadSource: '保存時のCSV行をダウンロード（JSON）',
    savedDownloadVerificationError: '保存済みの計算内容とレポートIDの一致を確認できませんでした。',
    verifyCorrectionSourceFiles:
      '両方のJSONを同じフォルダーに保存してください。プロジェクトのルートで files を保存先、csv を元のCSVファイルのパスに設定すると、修正IDに対応する保存済みの行と元のファイルを照合できます。',
    downloadCorrectionReport: 'この修正の保存済み計算をダウンロード（JSON）',
    verifyOffline: '根拠ファイルをオフラインで検証する',
    downloadVerificationReport: 'この数値を含む保存済み計算をダウンロード（JSON）',
    verifyOfflineFiles:
      'このコマンドは、選択した数値の根拠と元の CSV の両方を照合します。根拠と計算のJSONを同じフォルダーに保存してください。プロジェクトのルートで、files を保存先、csv を元の CSV ファイルのパスに合わせて実行します。',
    downloadSourceScope:
      'このファイルには、選択した取引のCSV行と、この金額の根拠となる取引の一覧が含まれます。',
    currentEvent: '現在の取引',
    withdrawalRecord: '取り消しの記録',
    savedCorrections: '保存した修正履歴',
    correctionsForSource:
      'この取引と対応する振替の修正履歴です。取り消しや計算に反映されなかった修正も含みます。',
    clearCorrectionSource: '取引の絞り込みを解除',
    correctionScope:
      '対象年の取引に対する修正を保存時点の状態で表示します。修正を選ぶと、メモと保存済みのCSV行を確認できます。',
    correctionGroups: {
      all: 'すべての修正',
      unrecorded: '元の通貨が未記録の適用額',
      excluded: '通貨の違いで除外',
      spam: '保存時に適用されたスパム指定',
      inactiveSpam: 'その他のスパム指定',
    },
    savedSpamScope:
      '指定のみを集計します。取り消しの記録は詳細から確認できます。その他には保存時に適用状況を確認できなかった指定も含まれます。',
    checkCorrectionCurrency:
      '元の通貨が記録されていない金額をレポートの通貨として扱いました。取引記録と照合してください。',
    correctionPages: '修正履歴のページ',
    correctionDetails: '修正の詳細',
    hideCorrections: '修正一覧を閉じる',
    linkedCorrections: 'このCSV行に関連する修正',
    correctionId: '修正ID',
    lookupCorrection: 'overrides.csv の修正ID',
    findCorrectionRows: 'CSV行を検索',
    showCorrectionSources: 'すべての修正元CSV行を表示',
    missingLegRows: '保存済みのCSV行はありません',
    noCorrectionRows: 'このレポートには、この修正IDに対応する保存済みCSV行がありません。',
    correctionSources: '修正の元になったCSV行',
    sourceError: '保存時のCSV行を取得できませんでした。',
    unroundedDisposal: '丸め前の譲渡明細',
    feeExpenses: '経費',
    lotRows: 'ロット',
    yearEndQuantity: '年末数量',
    reductions: 'このロットから減った数量と取得費',
    lotStart: '当初',
    lotRemaining: '処理後の残高',
    lotActions: { sale: '売却', swap: '交換', spend: '支払い', fee: '手数料', transfer: '移動' },
    yearEndCostBasis: '年末取得費',
    archivedRules: 'ルール集',
    accountantPackage: '税理士向け資料をダウンロード（ZIP）',
    archive: '表示中のレポートを保存',
    history: '保存済みレポート',
    savedAt: '保存日時',
    missingReportZone: 'タイムゾーン不明',
    downloadSaved: 'ダウンロード（JSON）',
    localCopy: {
      title: '手元のJSONと照合',
      hint: 'ダウンロードしたJSONまたは会計用ZIP内の calculation.json を選んでください。保存済みの計算結果を検証して取得し、このブラウザで照合します。選んだファイルは送信されません。',
      pick: '照合するJSONファイル',
      package: {
        title: '会計用ZIPを照合',
        hint: 'ブローカー明細の原本を含まない通常のZIPを選んでください。保存済みレポートから再作成したZIPを取得し、ブラウザで全バイトを照合します。選んだファイルは送信されません。',
        pick: '通常の会計用ZIP',
      },
      originals: {
        title: 'ブローカー明細の原本を含むZIPを照合',
        hint: 'ブローカー明細のCSV原本を含むZIPを選んでください。照合のため、原本を含むZIPを再取得します。選んだファイルは送信されません。',
        pick: 'ブローカー明細の原本を含む会計用ZIP',
      },
      zipMatch:
        'この保存済みレポートから現在作成できるZIPと完全に一致しました。税務上の正しさを保証するものではありません。',
      zipDifferent:
        'ZIPが異なります。レポートとZIPの種類をご確認ください。以前の形式や再圧縮したファイルでは、金額が同じでも差が出ることがあります。',
      worksheets: {
        title: 'ワークシートのCSVを照合',
        hint: '会計用ZIPを展開し、下記のうち含まれているCSVをまとめて選んでください。ブラウザが検証済みの計算結果を取得して照合します。ファイルは送信されません。',
        pick: 'ワークシートと小計のCSV',
      },
      unsupported: '下記のファイル名のまま選んでください。ほかのファイルは除いてください。',
      unavailable: 'この計算結果には照合できるワークシートがありません。',
      allMatch:
        '必要なワークシートのCSVがすべてバイト単位で一致しました。ほかの資料や税務上の正しさは確認していません。',
      review: '下記の結果を確認し、必要なファイルをすべて選び直してください。',
      same: '一致',
      changed: '内容が異なります',
      missing: '未選択',
      duplicate: '同じ名前のファイルが複数あります',
      extra: 'この計算結果には含まれません',
      clearFiles: '選択を解除',
      pending: '照合中…',
      match:
        '保存済みの計算結果とバイト単位で一致しました。税務上の正しさを保証するものではありません。',
      different: '保存済みの計算結果と異なります。空白や改行の変更でも不一致になります。',
      failed: '照合できませんでした。ファイルと接続を確認し、もう一度お試しください。',
      clear: '選択を解除',
    },
    savedPackageError:
      '税理士向け資料を作成できませんでした。保存済みレポートに戻り、利用状況を確認してください。',
    savedPackageVerificationError:
      '保存済みレポートのIDと内容を検証できなかったため、税理士向け資料を作成できませんでした。',
    savedPackageSourceError:
      'この保存済みレポートで使用した証券会社の明細を確認できませんでした。保存済みレポートに戻ると、元のJSONをダウンロードできます。',

    preview: '現在の計算と比較',
    previewTitle: '保存前に再計算の差分を確認',
    previewAfter: '現在の計算',
    issueComparison: '要確認項目の比較',
    archivedQueue: '保存時の要確認項目',
    archivedScope: '保存時のレポートの順序で表示しています。その後の修正は反映されません。',
    archivedEmpty: 'この計算に要確認項目はありません。',
    archivedError: '保存時の項目を確認できません。レポートと順位をご確認ください。',
    issuePosition: (rank: number, total: number) => `全${total}件中${rank}件目`,
    issueRank: '項目の順位',
    viewIssue: '項目を表示',
    issueNext: '次の項目',
    issuePrev: '前の項目',
    issueKnown: '影響額の見積もりあり',
    backToIssue: '比較した要確認項目に戻る',
    issueChangedRows: '変化した項目を確認',
    issueSample:
      '比較先で追加された項目または影響額の有無が変わった項目を最大10件、比較元のみにある項目を最大10件表示します。保存時の順位から詳細を確認できます。',
    issueEventMissing: 'この項目には取引が記録されていません。',
    issueNoSource: 'この取引の保存済みCSV行を確認できません。',
    issueSourcePosition: (index: number, total: number) => `根拠取引 ${index} / ${total}`,
    issueTransfer: '照合された振替',
    issueSourcePrev: '前の根拠取引',
    issueSourceNext: '次の根拠取引',
    issueSource: '保存時のCSV行を確認',
    verifyIssueFiles:
      'CSV行と検証済みレポートをダウンロードし、元のCSVを内容を変えずに original.csv として同じダウンロードフォルダに置きます。プロジェクトのルートで以下を実行し、選択した順位、取引、元の行を確認します。コマンドはファイルと別に保管してください。',
    issuePresence: (left: number, both: number, right: number) =>
      `比較元のみ ${left} 件 · 両方 ${both} 件 · 比較先のみ ${right} 件`,
    issueUnknown: (left: number, right: number) =>
      `影響額が不明な項目（比較元 → 比較先） ${left} 件 → ${right} 件`,
    issueTransitions: (known: number, unknown: number) =>
      `両方にある項目のうち、影響額が判明したもの ${known} 件、不明になったもの ${unknown} 件。`,
    issueCaution: '比較先にない項目が解決済みとは限りません。計算範囲や入力内容をご確認ください。',
    comparisonPeriods:
      '比較する金額は、各レポートに記載された対象国、対象年、タイムゾーンに基づいています。',
    periodChanged: '対象国または対象年が異なります。金額を比較する前に対象範囲をご確認ください。',
    zoneChanged:
      '計算のタイムゾーンが異なります。日付の変わり目に行った取引は、計上日や対象年が変わることがあります。',
    currencyChanged: '表示通貨が異なります。金額は共通の通貨に換算されていません。',
    previewScope: '保存済みレポートと同じ国・対象年を設定してください。',
    previewStale: '確認中に計算結果が変わりました。最新の結果で比較をやり直してください。',
    restartPreview: '比較をやり直す',
    previewError: '現在の計算と保存済みレポートを比較できませんでした。',
    backToOutcome: '比較した修正結果に戻る',
    backToChange: '比較した金額に戻る',
    compareTitle: '保存済みレポートの比較',
    chooseBefore: '比較元に選ぶ',
    chooseAfter: 'このレポートと比較',
    backToSelection: 'レポートの選択に戻る',
    beforeReport: '比較元のレポート',
    unavailableBaseline: '比較元のレポートを確認できません。別の保存済みレポートを選んでください。',
    afterReport: '比較先のレポート',
    inputsChanged: '変更された入力項目',
    outcomeTitle: '修正の適用結果',
    outcomeScope:
      '計算に記録された全期間の結果を修正IDと取引IDで照合します。メモや並び順の変更は含みません。',
    outcomeCounts: (added: number, removed: number, changed: number) =>
      `変更後のみ ${added}件・変更前のみ ${removed}件・適用結果または理由の変更 ${changed}件`,
    outcomesSame: '修正の適用結果と理由に変更はありません。',
    showOutcomes: (shown: number, total: number) => `差分を表示（全${total}件中${shown}件）`,
    allOutcomes: 'すべての差分は比較結果のJSONで確認できます。',
    previewOutcomes: 'すべての差分を取得するには、計算を保存して両方のレポートを比較してください。',
    unchangedInputs: '入力項目のハッシュ値に変更はありません。',
    changedOutputs: (count: number) => `変更された出力値（${count}件）`,
    noChanges: '出力値はすべて一致しています。',
    changeNumber: (total: number) => '変更番号（1〜' + total + '）',
    goToChange: '変更に移動',
    changeMissing: 'この番号の変更はありません。',
    firstChanges: '最初の変更ページへ',
    changedOutputRange: (first: number, last: number, total: number) =>
      `変更された出力値（全${total}件のうち${first === last ? first : first + '〜' + last}件目）`,
    lastChanges: '最後の変更ページへ',
    noPage: 'このページに変更項目はありません。',
    comparisonError: '両方の保存済みレポートを取得して検証できませんでした。',
    downloadPreview: 'プレビューの変更項目をすべてダウンロード（JSON）',
    previewDownloadUnsupported:
      'プレビュー全体のファイルを確認できませんでした。プレビューに戻るとページごとに変更項目を確認できます。',
    verifyComparison: '差分ファイルをオフラインで検証する',
    verifyComparisonFiles:
      '上の2つのレポートIDから各計算結果をダウンロードし、すべての差分も保存してください。IDを別途保管した記録と照合してください。必要に応じて保存先やファイル名を変更し、リポジトリのルートで実行してください。全件が一致すると、両方のIDと件数が表示されます。',
    downloadComparison: 'すべての差分をダウンロード（JSON）',
    comparisonDownloadError:
      '差分ファイルをダウンロードできませんでした。保存済みレポートに戻り、比較する2件をもう一度開いてください。',
    comparisonDownloadUnsupported:
      'APIから完全な差分ファイルを取得できませんでした。ブラウザーの戻るボタンで比較画面に戻ると、ページごとに差分を確認できます。',
    swap: '比較の向きを入れ替える',
    path: 'レポート内の位置（JSON Pointer）',
    recordFields: (n: number) => `レコードを表示（${n}項目）`,
    listItems: (n: number) => `リストを表示（${n}件）`,
    beforeValue: '変更前',
    afterValue: '変更後',
    yenChangesHere: 'このページの円単位の変更',
    backToYenChanges: '円単位の変更一覧に戻る',
    usChangesHere: 'このページの米ドルの変更',
    backToUSChanges: '米ドルの変更一覧に戻る',
    usTerm: { shortTerm: '短期', longTerm: '長期' },
    ordinaryIncome: '通常所得',
    beforeRounding: '丸め前',
    afterRounding: '丸め後',
    afterMinusBefore: '変更後 − 変更前',
    absent: '項目なし',
    previousChanges: '前の変更項目',
    nextChanges: '次の変更項目',
    inputs: {
      ledger: '取引台帳',
      overrides: '修正履歴',
      prices: '価格',
      openingPositions: '期首残高',
      settings: '計算設定',
      brokerEvidence: '証券会社の資料',
    },
    savedCountry: '申告する国',
    savedYear: '対象年分',
    savedOrder: '並び順',
    byReportId: 'レポートID順',
    newestSaved: '保存日時が新しい順',
    oldestSaved: '保存日時が古い順',
    resetSavedSearch: '絞り込みと並び順をリセット',
    allCountries: 'すべての国',
    allYears: 'すべての年',
    filterSaved: 'レポートを絞り込む',
    clearSavedFilters: '絞り込みを解除',
    invalidSavedFilters:
      '国と並び順は一覧から選び、年は2009年から2100年の範囲で入力してください。すべて省略できます。',
    unconfirmedFilters:
      '絞り込みまたは並び順を確認できませんでした。条件をリセットしてやり直してください。',
    noFilteredReports: '条件に一致する保存済みレポートはありません。',
    noSaved: '保存済みのレポートはありません。',
    firstSaved: '最初のページへ',
    clearBefore: '比較元の選択を解除',
    previousSaved: '前の50件',
    nextSaved: '次の50件',
    changed: 'レポートの内容が変わりました。最新のレポートを確認してから保存してください。',
    archiveError: '保存済みレポートを確認できませんでした。',
    archiveDemo: 'APIに接続すると、レポートを保存して後から取得できます。',
    packageError: 'ZIPを作成できませんでした。もう一度お試しください。',
    legacyDownload: 'このレポートは旧形式のため、検証用のIDがありません。',
    matchedTransfers: '口座間で照合された入出金（台帳全期間）',
    previousTransfers: '前の入出金',
    nextTransfers: '次の入出金',
    withdrawal: '出金',
    deposit: '入金',
    inferredFee: '差額から推定した手数料',
    outsideMatchYear: '出金と入金はいずれも対象年外です。',
    missingMatchEvidence: 'このレポートには照合の詳細が保存されていません。',
    ledgerLines: 'Form 8949 の台帳明細',
    ledgerPart: '区分',
    ledgerDescription: '譲渡資産（クリックで譲渡明細へ）',
    shortPart: 'Part I（短期）',
    longPart: 'Part II（長期）',
    returnFigures: (currency: string) =>
      currency === 'JPY'
        ? '確定申告に記入する金額（円未満切り捨て）'
        : `申告用の金額（${currency}）`,
    disposals: '譲渡（売却・交換・手数料支払い）',
    income: '受取（ステーキング・エアドロップ等）',
    holdings: '年末の保有',
    openLots: (asset: string, wallet: string, count: number) =>
      `${wallet} の ${asset} の年末残高（${count}ロット）`,
    allWallets: '全ウォレット',
    holdingsHistory:
      '資産を選ぶと、対象年の年末までの取引履歴が開きます。期首残高と修正内容は別途ご確認ください。',
    asset: '資産',
    account: '口座',
    disposedAt: '譲渡日',
    proceeds: '譲渡価額',
    costBasis: '取得費',
    gain: '損益',
    term: '期間',
    short: '短期',
    long: '長期',
    why: '計算の根拠',
    priceSource: '評価根拠',
    savedNetProceeds: 'Form 8949 の譲渡価額は、売却手数料を差し引いた後に丸めた金額です。',
    savedScope: '保存済みレポート',
    savedGrossProceeds: '手数料控除前の譲渡価額',
    savedSourceUnavailable: '保存された記録から評価根拠を確認できません。',
    sellingCosts: '売却手数料',
    receivedAt: '受取日',
    value: '時価',
    taxable: '課税',
    quantity: '数量',
    averageCost: (m: string) => `${m}による平均取得単価`,
    poolBeforeSale: '譲渡直前の数量・取得価額',
    openingPool: '年初の数量・取得価額',
    acquiredInYear: '年内の取得数量・取得価額',
    annualUnitCost: '総平均単価',
    acquiredThrough: (at: string) => `年初から ${at} までの取得数量・取得価額`,
    previewUnitCost: '売却予定時点の平均取得単価',
    allocatedBasis: '譲渡数量・配分された取得費',
    lotHistory: '取得費の履歴',
    backToReport: 'レポートに戻る',
    basisChanged:
      'このリンクは現在の取得費の計算と一致しません。レポートから履歴を開き直してください。',
    disposalMissing: 'このレポートには該当する譲渡がありません。',
    noIndividualLot: 'この譲渡に対応する個別のロットはありません。',
    lotTrail: '取得から譲渡口座までのロット',
    disposedQuantity: 'この譲渡に使った数量',
    originalLotQuantity: 'ロット作成時の数量',
    originalLotBasis: 'ロット作成時の取得費',
    lotOrigin: '取引の種類',
    incompleteLotHistory: 'ロット履歴の一部を確認できません。',
    acquiredAt: '取得日',
    noLinkedEvent: '取引記録なし',
    transferredLot: (date: string) => `移動したロット（取得日：${date}）`,
    lotFrom: (origin: string, date: string) => `${date}の${origin}で取得したロット`,
    shortfall: '履歴にない数量のため取得費0円として計算',
    rules: '適用したルール',
    origins: {
      purchase: '購入',
      swap: '交換',
      income: '受取',
      external_deposit: '外部からの入庫',
      opening_position: '期首残高',
      transfer: '移動',
      shortfall: '履歴不足',
    } as Record<string, string>,
    meta: (pack: string, engine: string, tz: string) =>
      `ルール ${pack} ・ 計算エンジン ${engine} ・ ${tz}`,
    none: 'ありません。',
    draft: '下書き',
  },
  settings: {
    title: '設定',
    jurisdiction: '申告する国',
    taxYear: '対象年分',
    method: '取得価額の計算方法',
    methodNote:
      '日本では、届出をしない場合は総平均法になります。変更には税務署への届出が必要です。',
    timeZone: 'タイムゾーン',
    timeZoneNote: (fallback: string) =>
      `取引日（課税年度・保有期間）の判定に使います。空欄の場合は ${fallback} です。`,
    language: '表示言語',
    save: '保存',
    backend: '接続先',
    backendDemo: 'デモ（内蔵のサンプルデータ）',
    backendApi: 'svdt API',
  },
  issue(i: IssueDescription, fmt: (v: string) => string, view?: 'preview'): string {
    const p = i.params;
    if (view === 'preview' && i.kind === 'missing_acquisition_date') {
      const deposit = p ? `${p['quantity']} ${p['asset']} の入庫分` : '入庫分';
      return `${deposit}の取得日が不明です。この数量を売却する場合、保有期間は不明として試算します。`;
    }
    if (!p) return i.message;
    switch (i.kind) {
      case 'missing_price':
        return `${p['quantity']} ${p['asset']} の時価がわかりません。価格が入力されるまで${fmt('0')}として計算しています。`;
      case 'negative_balance':
        if (p['reason'] === 'same_account_transfer')
          return `${p['accountId']} 内の振替数量が、この口座の記録上の残高を ${p['shortfall']} ${p['asset']} 上回っています。口座名を確認し、不足している取引履歴を取り込んでください。`;
        if (p['reason'] === 'disposal_source_balance')
          return `${p['accountId']} から払い出した数量のうち ${p['shortfall']} ${p['asset']} は、全口座の取得価額を適用できますが、この口座の履歴では残高が不足しています。口座名を確認し、不足している振替や取得の履歴を取り込んでください。`;
        if (p['reason'] === 'transfer_source_balance')
          return `${p['accountId']} からの送金数量が、この口座の記録上の残高を ${p['shortfall']} ${p['asset']} 上回っています。送金元の口座名を確認し、不足している取引履歴を取り込んでください。`;
        return `履歴上の保有量より ${p['shortfall']} ${p['asset']} 多く払い出しています。不足分は取得価額${fmt('0')}として計算しています。不足している取引履歴を取り込んでください。`;
      case 'missing_basis':
        return `外部から入庫した ${p['quantity']} ${p['asset']} の取得価額がわかりません。${fmt('0')}として計算しています。`;
      case 'missing_acquisition_date':
        return `外部から入庫した ${p['quantity']} ${p['asset']} の取得日がわかりません。保有期間を入庫日から数えているため、売却が短期として扱われる場合があります。`;
      case 'unmatched_withdrawal':
        return `${p['quantity']} ${p['asset']} が接続されていないウォレットへ出庫されました。自分のウォレットへの移動（課税なし）として扱っています。売却や支払いだった場合は課税対象です。`;
      case 'method_not_allowed':
        return `${p['requested']} はこの国では使えないため、${p['used']} で計算しています。`;
      case 'unsupported_history_year':
        return `${p['year']}年のルールは未対応のため、${p['appliedYear']}年のルールで処理しました。引き継いだ取得価額を確認してください。`;
      case 'orphaned_override':
        return `修正の対象だった取引（${p['eventId']}）が見つからないため、修正は適用されていません。`;
      case 'invalid_override':
        return `修正を取引（${p['eventId']}）に適用できませんでした。${correctionReason('ja', p['reason'])}`;
      case 'opening_position_order':
        return `${i.asset} の期首残高より前に取引があります。取得価額をまとめて計算するため、期首残高は既存の残高に加算しています。`;
      case 'basis_currency_mismatch':
        return `取得価額の通貨（${p['currency']}）がレポートの通貨と異なるため、取得価額は不明として扱っています。`;
      case 'opening_position_mismatch':
        return `申告した期首残高（${p['declared']}）が履歴上の保有量（${p['held']}）と一致しません。`;
      default:
        return i.message + (i.impactKnown && i.impact ? ` (${fmt(i.impact.max)})` : '');
    }
  },
  suggestion(i: Issue, currency: string, _hasQuoteTime: boolean): string | null {
    const s = i.suggestedResolution;
    if (!s) return null;
    const a = s.override.action;
    if (a.type === 'set_unit_price') {
      if (s.referenceQuote && s.referenceQuote.asset !== a.asset)
        return `最も近い時点の為替レートから換算した価格 ${a.unitPrice} ${currency}/${a.asset} を使う`;
      return `最も近い時点の価格 ${a.unitPrice} ${currency}/${a.asset} を使う`;
    }
    if (a.type === 'classify_withdrawal' && a.as === 'own_wallet') {
      return '自分のウォレットへの移動として確定する';
    }
    return s.message;
  },
};

type Dict = typeof ja;

const en: Dict = {
  brand: 'svdt',
  tagline: 'The crypto tax engine you can actually check.',
  nav: {
    overview: 'Overview',
    import: 'Import',
    transactions: 'Transactions',
    fixes: 'Fix queue',
    report: 'Report',
    settings: 'Settings',
  },
  sharedDemoBanner:
    'Read-only demo. Explore the sample data here. File uploads and transaction edits are disabled.',
  demoBanner:
    'Demo mode: running on sample data. Anything you import is lost when the server restarts.',
  disclaimer: 'Tax rules are drafts pending professional review. Results are not tax advice.',
  activeWorkspace: 'Active workspace',
  jurisdiction: { jp: 'Japan', us: 'United States' },
  method: {
    TOTAL_AVERAGE: 'Total average (総平均法)',
    MOVING_AVERAGE: 'Moving average (移動平均法)',
    FIFO: 'First in, first out (FIFO)',
    HIFO: 'Highest in, first out (HIFO)',
    LIFO: 'Last in, first out (LIFO)',
  },
  yearLabel: (y: number) => `Tax year ${y}`,
  overview: {
    title: (y: number) => `Your ${y} tax position`,
    jpHeadline: 'Miscellaneous income from crypto (雑所得)',
    reviewYen: 'Review yen amounts in the report',
    usShort: 'Short-term gain',
    usLong: 'Long-term gain',
    usIncome: 'Ordinary income (staking etc.)',
    revenue: 'Revenue (収入金額)',
    expenses: 'Necessary expenses (必要経費)',
    disposals: 'From disposals',
    income: 'From crypto received',
    feeExpenses: 'Fee expenses',
    lossNote: "A loss can't offset other income, so the taxable amount is ¥0.",
    uncertainty: 'Estimated impact on taxable amounts',
    impactNote:
      'Each issue contributes its largest possible swing in either direction. Estimates can overlap. Unknown amounts are excluded.',
    priorityShare: (n: number, count: number, part: string, total: string, share: string) =>
      `The top ${n} of ${count} estimates account for ${part} of ${total} (${share}%).`,
    covered: (n: number, amount: string) =>
      n === 1 ? `One estimate of ${amount}.` : `All ${n} estimates total ${amount}.`,
    reviewTop: (n: number) =>
      `Review ${n === 1 ? 'the largest estimate' : 'the top ' + n + ' estimates'}`,

    upTo: (v: string) => `up to ${v}`,
    unknownCount: (n: number) => `${n} with unknown impact`,
    allClear: 'Nothing left to review.',
    topFixes: 'Biggest open items',
    seeAll: 'See all',
    data: 'Current ledger (all years)',
    countsUnavailable: 'Ledger counts are temporarily unavailable.',
    accounts: (n: number) => `${n} source ${n === 1 ? 'account' : 'accounts'}`,
    events: (n: number) => `${n} ${n === 1 ? 'transaction' : 'transactions'}`,
    importMore: 'Import history',
    noData: 'No transactions yet. Import a CSV export from your exchange.',
  },
  importPage: {
    title: 'Import history',
    intro:
      'Choose a CSV file exported from your exchange. The format is detected automatically, and importing the same file again never creates duplicates.',
    file: 'CSV file',
    templateGuide: 'Import a CSV from another exchange',
    templateId:
      'Give each transaction a unique id and reuse it for corrections. For a fee attached to a trade, transfer or withdrawal, enter its market value in fee_value and fee_value_currency if known.',
    downloadTemplate: 'Download the blank canonical CSV',
    templateInstructions:
      'Keep the column headers, add one transaction per row, and save as UTF-8 CSV. Include the time zone in timestamp (for example, 2025-01-02T10:00:00Z). Enter positive quantities and use one of the following values for type.',
    tradeExample: 'Example purchase of 0.01 BTC for 1,000 USD with a separate 5 USD fee',
    exampleAccount:
      'Leave the other columns blank for this example. A blank account uses the account name you enter on the import form.',
    templateTypes: {
      trade:
        'For a purchase, sale or swap, enter what you paid in sent_asset and sent_quantity and what you received in received_asset and received_quantity.',
      transfer:
        'For a move between your own accounts, enter sent_asset, sent_quantity and the destination account name in to_account.',
      income:
        'Enter received_asset and received_quantity. For staking rewards, enter staking in income_type.',
      deposit:
        'For coins arriving from outside, enter received_asset and received_quantity. If known, enter the original cost in cost_basis and cost_basis_currency.',
      withdrawal: 'For coins sent outside your accounts, enter sent_asset and sent_quantity.',
      fee: 'For a standalone fee, enter fee_asset and fee_quantity.',
      ignore: 'Skip this row. A timestamp is still required.',
    },
    account: 'Account name',
    accountHint: 'e.g. bitflyer, coincheck, wallet',
    earlierSelected: 'Earlier file selected for comparison',
    geminiGuide: 'Prepare a Gemini workbook (.xlsx)',
    workbookSlot:
      'For a Gemini .xlsx file, open Prepare a Gemini workbook below. The CSV selection has been cleared.',
    currentSheetRows: 'Find a row in the current workbook',
    earlierSheetRows: 'Find a row in the earlier workbook',
    sheetRowsHint:
      'Enter the starting CSV line from the preview or switch to a worksheet row number. Blank rows and line breaks inside cells can shift the original row number. Save a copy of the line numbers before importing if you need them later.',
    currentWorksheetRow: 'Current worksheet row',
    earlierWorksheetRow: 'Earlier worksheet row',
    searchFromWorksheet: 'Look up by worksheet row',
    searchFromCsv: 'Look up by CSV line',
    noCsvStart: 'This worksheet row has no entry in the prepared CSV.',
    csvStart: (n: number) => 'Prepared CSV starts this record on line ' + n + '.',
    currentCsvLine: 'Current CSV start line',
    earlierCsvLine: 'Earlier CSV start line',
    sheetRow: (n: number) => 'Original worksheet row ' + n,
    noSheetRow: 'No record starts on this line. Check the CSV line number.',
    currentSheetDownload: 'Save current line numbers (CSV)',
    earlierSheetDownload: 'Save earlier line numbers (CSV)',
    workbookFile: 'Gemini Exchange Transaction History workbook',
    workbookHint:
      'Choose the original single-sheet workbook to replace the selected CSV. Conversion runs on this device. Only the prepared CSV is sent when you choose Import.',
    workbookReading: 'Preparing the Gemini CSV on this device…',
    workbookReady: (n: number) =>
      'Prepared gemini-exchange.csv · ' +
      n +
      ' data rows. Check the CSV before uploading. Nothing has been sent.',
    workbookSize:
      'The workbook or its contents exceed the local limits. Download a shorter period and try again.',
    workbookInvalid:
      'The workbook could not be read. Try the original .xlsx file or prepare a CSV manually.',
    workbookLayout:
      'Use one visible exchange history sheet with the original English headings. Check dates and IDs before converting manually.',
    workbookColumns:
      'An unfamiliar amount or fee column contains data. Conversion stopped. Check all amounts and fees in the original workbook.',
    workbookFormula: 'This sheet contains formulas. Choose an original export with values only.',
    geminiInstructions:
      'For manual conversion, keep the original workbook. Export the Exchange Transaction History sheet as UTF-8 CSV with YYYY-MM-DD dates and HH:MM:SS.000 UTC times. Keep all fee columns. Compare every digit of trade IDs and quantities with the original. Only selected spot trades and transfers are supported. Check the CSV before uploading.',
    compareEarlier: 'Compare with an earlier CSV or Gemini workbook',
    earlierFile: 'Earlier file for comparison only (CSV or Gemini .xlsx)',
    earlierHint:
      'Choose an export from the same account in the same format. Only the current file can be uploaded. Select Check CSV before upload to compare on this device.',
    removeEarlier: 'Remove earlier file',
    earlierWorkbookFailed: 'Cannot compare the earlier workbook.',
    workbookMismatch:
      'A Gemini workbook can only be compared with Gemini Exchange Transaction History.',
    earlierWorkbookConverted:
      'The earlier workbook was converted on this device. Line numbers, import history and exact matches refer to the prepared CSV.',
    samePreparedCsv: 'The earlier prepared CSV and the current CSV are byte-for-byte identical.',
    comparisonTitle: 'Transaction IDs across both files',
    comparisonHint:
      'Only the first candidate for each ID is compared. Separate fee IDs count separately. An edited row with a generated ID may appear once on each side. This comparison does not check the ledger.',
    comparisonStatus: {
      unchanged: 'Same details',
      changed: 'Changed details',
      current_only: 'Current file only',
      earlier_only: 'Earlier file only',
    },
    earlierIssues: (warnings: number, repeats: number, skipped: number) =>
      'Earlier file · Warnings ' +
      warnings +
      ' · Repeated IDs ' +
      repeats +
      ' · Skipped rows ' +
      skipped,
    feeChangesTitle: 'Withdrawal fee changes',
    feeChangesHint:
      'Fees can change even when the withdrawal itself stays the same. These changes run from the earlier CSV to the current one. Only withdrawals with matching supplied IDs and clear fee ownership are included. Check the ledger separately.',
    feeChangesLabels: { added: 'Added', removed: 'Removed', changed: 'Changed' },
    feeChangesDownload: 'Download withdrawal fee changes and line numbers',
    timingTitle: 'When do transactions found in only one file occur?',
    timingHint:
      'Compare each transaction with the earliest and latest first candidates in the other file. The range includes both endpoints. A transaction within that range does not prove an omission.',
    timingLabels: {
      before: 'Before range',
      within: 'Within range',
      after: 'After range',
      unknown: 'Unavailable',
    },
    timingDownload: 'Download line numbers and timing for IDs in only one file',
    differentIds: (n: number) => 'Same details under different IDs (' + n + ')',
    differentIdsHint:
      'The details match across files, including fees. These may be separate transactions. Review the first line and row count for each file in up to five groups. No rows have been merged.',
    differentIdsLines: (
      current: number,
      currentCount: number,
      earlier: number,
      earlierCount: number,
    ) =>
      'Current line ' +
      current +
      ' (' +
      currentCount +
      (currentCount === 1 ? ' row)' : ' rows)') +
      ' · Earlier line ' +
      earlier +
      ' (' +
      earlierCount +
      (earlierCount === 1 ? ' row)' : ' rows)'),
    differentIdsDownload: 'Download matching groups',
    earlierIssueDownload: 'Download earlier warnings and repeats',
    comparisonConflicts: (count: number) =>
      count === 1 ? '1 ID has conflicting repeats' : count + ' IDs have conflicting repeats',
    comparisonSides: ({
      current,
      earlier,
      both,
    }: {
      current: number;
      earlier: number;
      both: number;
    }) =>
      'Conflict in current file only (' +
      current +
      ') · Earlier file only (' +
      earlier +
      ') · Both files (' +
      both +
      ')',
    comparisonConflictHint:
      'A later row differs from the first row with that ID. This can happen even when the first rows match across files. Check the line numbers in both exports before importing.',
    comparisonConflictDownload: 'Download comparison conflicts',
    comparisonFields: 'Changes by field',
    comparisonFieldsHint:
      'Open a field to see up to five line pairs. Each ID counts once for every field that changed.',
    comparisonFieldDownload: (field: string) => 'Download all changes to “' + field + '”',
    comparisonExamples: 'Changed details (up to five pairs)',
    comparisonPair: (current: number | null, earlier: number | null) =>
      'Current line ' + (current ?? 'unknown') + ' · Earlier line ' + (earlier ?? 'unknown'),
    comparisonDownload: 'Download CSV comparison',
    earlierErrors: {
      empty: 'Comparison unavailable. The earlier CSV is empty.',
      tooLarge: 'Comparison unavailable. The earlier CSV exceeds 4 MB.',
      unreadable: 'Comparison unavailable. Check the earlier CSV for formatting errors.',
    },
    earlierLine: (line: string) => 'Comparison unavailable. Earlier CSV · ' + line + '.',
    earlierMismatch: (detected: string, expected: string) =>
      'Comparison unavailable. The earlier CSV uses ' +
      detected +
      '. Choose an earlier export in the current format (' +
      expected +
      ').',
    earlierAmbiguous: (matches: string, expected: string) =>
      'Comparison unavailable. The earlier CSV matches multiple formats (' +
      matches +
      '). Choose an earlier export in the current format (' +
      expected +
      ').',
    earlierHeader: (expected: string, columns: string) =>
      'Comparison unavailable. Check the earlier CSV header. For ' +
      expected +
      ', include these columns in one row. ' +
      columns,
    checkFile: 'Check CSV before upload',
    checking: 'Checking this CSV on your device…',
    cancelCheck: 'Cancel check',
    clearCheck: 'Dismiss check',
    localCheck: 'This check runs in your browser. Only Import sends the file to the server.',
    checkTitle: 'File check · nothing saved',
    exactHeaderHint:
      'Extra or duplicate headings are not accepted. Check the report type. Keep any fee columns intact.',
    currentFileHistory: 'Current CSV · Import history',
    earlierFileHistory: 'Earlier CSV · Import history',
    bothFileHistory: 'Both CSVs · Import history',
    identicalExports:
      'These files are byte-for-byte identical. Choose another earlier CSV if you meant to compare different exports.',
    earlierOtherOnly:
      'The earlier CSV matched only receipts for a different account or format. Check that both files belong to the same account.',
    earlierMatchNote:
      'These receipts show past imports of the earlier CSV. Check which transactions are still in the ledger.',
    previousFile: (same: number, other: number) =>
      'Identical file in loaded history · ' +
      same +
      ' with this account and format · ' +
      other +
      ' with another account or format',
    reimportNote:
      'Check which transactions were saved. Importing again may replace existing transactions.',
    previousFileLink:
      'View current transactions from the latest match for this account and format (new tab)',
    sameReceipts: 'Receipts for this account and format',
    otherReceipts: 'Receipts for another account or format',
    receiptNote:
      'Counts reflect each upload at the time it was saved. Warnings and transactions open in a new tab.',
    pairConflictSummary: 'Which withdrawal or fee IDs repeat?',
    pairConflictHint:
      'Showing up to five skipped rows. The first use of an ID may also be skipped. Other accounts are checked only on upload.',
    unknownPairLine: 'Line unknown',
    firstWithdrawalId: (n: number | null) =>
      n === null
        ? 'Withdrawal ID repeated · first line unknown'
        : `Withdrawal ID first used on line ${n}`,
    firstFeeId: (n: number | null) =>
      n === null ? 'Fee ID repeated · first line unknown' : `Fee ID first used on line ${n}`,
    downloadPairConflicts: 'Download skipped withdrawal lines (CSV)',
    noFileMatch: 'No identical file in the loaded history. Transactions may still overlap.',
    uncheckedFiles: (count: number) => 'Earlier receipts that could not be checked · ' + count,
    fileCheckUnavailable:
      'Previous files could not be checked. The CSV preview is still available.',
    checkErrors: {
      invalidQuote: 'Quote the entire field and double any quotes inside it.',
      unclosedQuote: 'Close the quoted field and check the file again.',
      duplicateColumn: 'Fix the duplicate column name and check the file again.',
      ambiguousFormat: 'Several formats match. Choose one and check the file again.',
    },
    unmatchedStaking: (n: number) => 'Current CSV · Unmatched Kraken transfers (' + n + ')',
    earlierUnmatchedStaking: (n: number) => 'Earlier CSV · Unmatched Kraken transfers (' + n + ')',
    unmatchedStakingHint:
      'These rows were skipped as internal transfers. Check whether the same CSV includes the spot side. The first five are shown here. Download every line number, direction and reason code below.',
    unmatchedLine: (line: number, direction: 'stake' | 'unstake') =>
      'Line ' + line + ' · ' + (direction === 'stake' ? 'Stake' : 'Unstake'),
    unmatchedReason: {
      no_spot: 'No spot movement has the required asset and direction.',
      time: 'The spot movements are in the wrong order or more than 14 days apart.',
      quantity: 'No amount in the time window matches within 2% of the larger amount.',
      already_paired: 'Every matching spot row was paired with another transfer.',
    },
    unmatchedDownload: 'Download current unmatched transfers (CSV)',
    earlierUnmatchedDownload: 'Download earlier unmatched transfers (CSV)',
    stakingPairs: (n: number) => 'Current CSV · Kraken staking pairs (' + n + ')',
    earlierStakingPairs: (n: number) => 'Earlier CSV · Kraken staking pairs (' + n + ')',
    stakingHint:
      'These rows were skipped as transfers within Kraken. Check the matches against your records before importing. Up to five pairs appear here. The CSV lists every pair by direction and line number only.',
    stakePair: (spot: number, staking: number) =>
      'Spot line ' + spot + ' → staking line ' + staking,
    unstakePair: (staking: number, spot: number) =>
      'Staking line ' + staking + ' → spot line ' + spot,
    stakingDownload: 'Download current staking pairs (CSV)',
    earlierStakingDownload: 'Download earlier staking pairs (CSV)',
    generatedIds: (n: number) =>
      n === 1 ? '1 row uses a generated ID' : n + ' rows use generated IDs',
    normalizedRows: (n: number) =>
      n === 1
        ? '1 row has different cells but matches an earlier transaction.'
        : n + ' rows have different cells but match earlier transactions.',
    normalizedHint:
      'These rows have no supplied ID. The transaction details match, including fees, even when quantities are written differently. Check whether they are separate transactions. Up to five pairs are shown.',
    normalizedDownload: 'Download matches with different cells (CSV)',
    identifiedRows: (n: number) =>
      n === 1
        ? '1 row matches a transaction with a supplied ID'
        : n + ' rows match transactions with supplied IDs',
    identifiedHint:
      'The parsed details match, including fees. Check whether these are separate transactions. Up to five pairs are shown.',
    identifiedPair: (line: number, supplied: number) =>
      'Generated ID on line ' + line + ' · Supplied ID on line ' + supplied,
    identifiedDownload: 'Download matches with supplied IDs (CSV)',
    generatedHint:
      'Changing a row can create another transaction. Use a stable ID from the first import if you expect to make corrections.',
    generatedRepeats: (n: number) =>
      (n === 1 ? '1 row matches an earlier row.' : n + ' rows match earlier rows.') +
      ' Each is a separate candidate. Up to five pairs are shown.',
    generatedDownload: 'Download line numbers for generated IDs (CSV)',
    previewEvents: (n: number) => `${n} candidate transaction${n === 1 ? '' : 's'}`,
    repeatedIds: (n: number) =>
      `${n} candidate transaction${n === 1 ? ' repeats' : 's repeat'} an earlier ID in this file.`,
    blockedPairsPreview: (n: number) =>
      `${n} withdrawal ${n === 1 ? 'row has' : 'rows have'} a repeated ID. Each affected withdrawal and its fee will be skipped together. Check the original lines.`,
    skippedWithdrawalPairs: (n: number) =>
      `Skipped ${n} withdrawal and fee ${n === 1 ? 'pair' : 'pairs'} because one or both IDs conflicted.`,
    checkedClean: 'The parser reported no warnings.',
    repeatHint:
      'Only the first candidate for each ID can be saved. Up to five examples are shown per group. Grouped transactions use the first referenced line.',
    repeatPair: (line: number | null, first: number | null) =>
      `Repeat on line ${line ?? 'unknown'} · First on line ${first ?? 'unknown'}`,
    differingRepeats: (n: number) =>
      `${n} ${n === 1 ? 'repeat has' : 'repeats have'} different transaction details from the first candidate.`,
    matchingRepeats: (n: number) =>
      `${n} ${n === 1 ? 'repeat matches' : 'repeats match'} the parsed details of the first candidate.`,
    reviewRepeats: 'Check both lines in the original CSV before importing.',
    changedFields: 'See which fields changed',
    changedFieldsHint:
      'A repeat can count toward several fields. Each field shows up to five line pairs.',
    differenceNames: {
      timestamp: 'Transaction time',
      kind: 'Transaction type',
      incomeType: 'Income type',
      account: 'Account',
      asset: 'Asset',
      quantity: 'Quantity',
      fee: 'Fee',
      costBasis: 'Cost basis',
      acquiredAt: 'Acquisition time',
      sent: 'Sent amount added or removed',
      received: 'Received amount added or removed',
      sentAsset: 'Asset sent',
      sentQuantity: 'Quantity sent',
      sentValue: 'Value or currency sent',
      receivedAsset: 'Asset received',
      receivedQuantity: 'Quantity received',
      receivedValue: 'Value or currency received',
      other: 'Other details',
    },
    downloadConflicts: 'Download differing repeats (line numbers only, CSV)',
    downloadPreviewType: (label: string) => `Download lines for “${label}” (CSV)`,
    downloadIssues: 'Download all warnings and repeats (CSV)',
    issueContents:
      'Only issue codes and line numbers are included. Account names, transaction IDs and source values stay out of the file.',
    issueDownloadError: 'Could not start the download. Try again.',
    unitConflicts: (rows: number) =>
      `Conflicting units on ${rows} ${rows === 1 ? 'line' : 'lines'}`,
    unitConflictHint:
      'Compare the code after each amount with its asset or currency in the original file. The first five lines appear here. The CSV lists all affected source lines and template column pairs only.',
    unitConflictDownload: 'Download all conflicting unit pairs (CSV)',
    repeatChanges: (names: string) => 'Changed fields · ' + names,
    repeatUnchanged: 'Transaction details match.',
    downloadRepeatDetails: 'Download all repeats and changed fields (CSV)',
    traceRepeatTitle: 'Find repeated IDs by line',
    traceRepeatHint:
      'Enter the starting line of either the first or a repeated candidate in the original CSV. Transactions and their separate fees count individually.',
    traceRepeatAll: 'All repeats',
    traceRepeatDiffering: 'Only differing repeats',
    traceRepeatChecking: 'Checking repeats…',
    traceRepeatFailed: 'Could not read the repeat list. Try again.',
    traceRepeatNone: 'No matching repeats for this line.',
    traceRepeatRange: (first: number, last: number, total: number) =>
      first + '–' + last + ' of ' + total,
    findPreviewWarnings: 'Find warnings by line',
    findPreviewHint:
      'Enter the first line of a record in the original CSV. This checks all warnings, including those beyond the examples. Repeated transaction IDs are excluded.',
    findPreviewLine: 'Find warnings',
    findPreviewFile: 'File-level warnings',
    invalidPreviewLine: 'Enter a positive line number of up to nine digits without leading zeros.',
    checkingPreviewLine: 'Checking warnings…',
    failedPreviewLine: 'Could not read the warning list. Try again.',
    emptyPreviewLine: 'No matching warnings.',
    exampleLines: 'Up to five source lines are shown for each warning type.',
    checkLimit: 'Import checks against the existing ledger, so the number saved may differ.',
    format: 'Format',
    auto: 'Detect automatically',
    unverified: 'unverified',
    submit: 'Import',
    submitting: 'Importing…',
    result: 'Result',
    rows: (n: number) => `${n} row${n === 1 ? '' : 's'}`,
    parsedRows: (n: number) => `${n} source ${n === 1 ? 'row' : 'rows'} parsed`,
    savedTransactions: (n: number) =>
      `${n} ledger ${n === 1 ? 'transaction' : 'transactions'} saved`,
    skipped: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'} skipped during parsing`,
    supersededWithdrawalFees: (n: number) =>
      `This correction removed ${n} previous withdrawal ${n === 1 ? 'fee' : 'fees'} from the current ledger.`,
    conflictingIds: (first: number, last: number, total: number) =>
      `Ledger transaction IDs (${first}–${last} of ${total})`,
    conflicts: (n: number) =>
      `${n} ID ${n === 1 ? 'conflict' : 'conflicts'} within this file or with another account`,
    warnings: 'Rows that need attention',
    accountTransactions: (account: string) => `View transactions for ${account}`,
    allAtLine: (n: number) => `Check all saved warnings for line ${n} (new tab)`,
    previousEntry: (id: string) => `Review earlier ledger entry (${id})`,
    onlyEarlierEntryWarnings: (n: number) =>
      `Only show warnings with earlier ledger entries (${n})`,
    openSavedWarning: (line: number | null) =>
      line === null
        ? 'Open saved file warning (new tab)'
        : `Open saved warning at line ${line} (new tab)`,
    savedWarnings: (count: number) =>
      `${count} warning${count === 1 ? '' : 's'} (opens in a new tab)`,
    noWarnings: 'This import has no warnings.',
    warningType: 'Warning type',
    warningLine: 'CSV line',
    warningLineHelp:
      'Enter the first line of a CSV record or leave blank for all lines. Type counts cover the entire receipt.',
    clearWarningFilters: 'Clear warning filters',
    noMatchingLine: 'No warnings match these filters on this line.',
    allWarningTypes: 'All warning types',
    warningTypeCount: (label: string, count: number) => `${label} (${count})`,
    applyWarningFilter: 'Apply filter',
    warningPage: (last: number) => `Page (1–${last})`,
    goToWarningPage: 'Go to page',
    noMatchingWarnings: 'No warnings of this type.',
    unsupportedWarningFilter:
      'This API could not confirm the warning filter. Clear the filters to view the receipt.',
    warningTypeNames: {
      unknown_type: 'Unknown transaction type',
      unsupported_type: 'Unsupported transaction type',
      invalid_number: 'Invalid number',
      invalid_timestamp: 'Invalid timestamp',
      unrecognized_row: 'Unrecognized row',
      assumption: 'Assumption',
    },
    previousWarnings: 'Previous warnings',
    nextWarnings: 'Next warnings',
    warningRange: (first: number, last: number, total: number) =>
      `Warnings ${first}–${last} of ${total}`,
    line: (n: number | null) => (n === null ? 'File' : `Line ${n}`),
    history: 'Past imports',
    downloadWarningCsv: 'Download all matching warnings (CSV)',
    warningCsvDetails: 'The CSV includes only warning codes and source line numbers.',
    downloadWarningPage: 'Download this warning page (JSON)',
    downloadMatchingImports: 'Download matching imports (JSON)',
    historyPages: 'Import history pages',
    previousPage: 'Previous page',
    nextPage: 'Next page',
    historyRange: (start: number, end: number, matches: number, total: number) =>
      `Showing ${start}–${end} of ${matches} matching imports (${total} total)`,
    historyAccount: 'History account',
    historySearch: 'Find by filename, import ID or format',
    historyId: 'Import ID',
    allAccounts: 'All accounts',
    noWritesFilter: 'Only imports with zero transactions saved',
    conflictFilter: 'Only imports with recorded ID conflicts',
    conflictTotal: 'ID conflicts',
    downloadRecordedConflicts: 'Download ID conflict lines (CSV)',
    conflictGuide:
      'Check the uploaded CSV. For repeated_id, compare the two lines. For other_account, check which account owns the ID.',
    skippedPairTotal: 'Withdrawal and fee pairs skipped',
    removedFeeTotal: 'Earlier withdrawal fees removed',
    warningFilter: 'Only imports with warnings',
    matchingImports: (count: number, total: number) => `Showing ${count} of ${total} imports`,
    clearFilters: 'Clear filters',
    historyDate: 'Imported on',
    historyRows: 'Source rows parsed',
    importTransactions: 'View current transactions from this import',
    historySaved: 'Ledger transactions saved',
    writeCountUnknown: 'Not recorded',
    historyWarnings: 'Warnings',
    historyUnavailable: 'Your import history could not be loaded.',
    savedWarningsUnavailable: 'The warnings for this import could not be loaded.',
    retryWarnings: 'Retry loading warnings',
    reloadingWarnings: 'Loading warnings…',
    retryHistory: 'Retry loading history',
    reloadingHistory: 'Loading history…',
    noHistory: 'No imports yet.',
    requiredHeader: (name: string, columns: readonly string[]) =>
      `Check the CSV header or choose a different format. ${name} requires all of these columns in one row: ${columns.join(', ')}.`,
    unverifiedNote:
      "This format hasn't been checked against real exports yet. Compare the result with your exchange's records.",
    errors: {
      readOnly: 'File uploads are disabled in this demo.',
      checkFailed: 'The browser could not check this file. Nothing was uploaded.',
      noFile: 'Choose a file.',
      badAccount: 'Use letters, digits, dots, hyphens or underscores (up to 64).',
      tooLarge: 'The file is too large (4 MB maximum).',
      invalidQuote:
        'Quote the entire field and double any quotes inside it. Then upload the corrected CSV.',
      unclosedQuote:
        'A quoted field is missing its closing quote. Correct the CSV and upload it again.',
      duplicateColumn:
        'A column name appears more than once. Keep one column with that name and import the file again.',
      ambiguousFormat:
        'The headings match more than one format. Select the format you want and upload the same file again.',
      unknownFormat:
        'Unrecognized format. Copy your transactions into the template below and check the completed CSV with automatic detection.',
      generic: 'The import failed.',
    },
  },
  tx: {
    sourceAccount: 'Import account',
    assetId: 'Asset ID',
    assetExample: 'BTC or fiat:USD',
    throughYear: (year: string, zone: string) => `Through December 31, ${year} (${zone})`,
    yearOnly: (year: string, zone: string) => year + ' only (' + zone + ')',
    yearRange: (first: string, last: string, zone: string) =>
      (first === last ? first + ' only' : first + '–' + last) + ' (' + zone + ')',
    chooseYears: 'Choose a year range',
    startYear: 'First year',
    endYear: 'Last year',
    applyYears: 'Apply years',
    reversedYears: (first: string, last: string) =>
      'The first year (' + first + ') comes after the last year (' + last + ').',
    swapYears: 'Swap years and view transactions',
    rangeHint: (zone: string) =>
      'Includes January 1 of the first year through December 31 of the last year in ' +
      zone +
      '. This filter leaves calculations unchanged.',
    rangeUnavailable: 'This server cannot yet filter transactions by year range.',
    showAllYears: 'Show all years',
    yearUnavailable: 'This server does not yet support a year-end cutoff.',
    currentImport: 'Import ID',
    importChanges:
      'Only transactions still linked to this import are shown. Later uploads may have replaced some rows.',
    importUnavailable: 'This server cannot yet filter transactions by import.',
    assetUnavailable: 'This server does not yet support filtering by asset.',
    assetHistory: (id: string, wallet?: string) =>
      wallet ? `Review ${id} transactions in ${wallet}` : `Review ${id} transactions`,
    wallet: 'Transaction wallet',
    walletHistory: (wallet: string) => `Review transactions for ${wallet}`,
    schema: 'JSON schema',
    exportAll: 'Download the full ledger',
    exportMatching: 'Download matching transactions',
    exportOne: 'Download this transaction',
    oneJson: 'This transaction (JSON)',
    oneCsv: 'This transaction (CSV)',
    matchingJson: 'Matching transactions (JSON)',
    matchingCsv: 'Matching transactions (CSV)',
    downloadJson: 'All transactions (JSON)',
    downloadCsv: 'All transactions (CSV)',
    title: 'Transactions',
    allKinds: 'All types',
    trade: 'Trade (buy, sell or swap)',
    filter: 'Apply filters',
    clearFilters: 'Clear filters',
    matchCount: (shown: number, total: number) =>
      `Showing ${shown} of ${total} matching ${total === 1 ? 'transaction' : 'transactions'}.`,
    noMatches: 'No matching transactions on this page.',
    backToResults: 'Back to filtered transactions',
    date: 'Date',
    account: 'Account',
    type: 'Type',
    detail: 'Details',
    source: 'Source',
    relatedLines: (year: number) => `See ${year} report lines for this transaction`,
    relatedFixes: (year: number) => `Review ${year} issues and corrections for this transaction`,
    all: 'All transactions',
    missing: 'This source transaction could not be found.',
    sourceLines: (lines: string) => `Line${lines.includes(',') ? 's' : ''} ${lines}`,
    originalRows: 'Original CSV rows',
    coinbaseDuplicateColumns: (columns: string) =>
      `Repeated Coinbase CSV headings (${columns}). Compare the values in those columns with the original Coinbase record.`,
    coinbaseUnitConflict: (
      line: number,
      field: string,
      unit: string,
      reference: string,
      expected: string,
    ) =>
      `On CSV line ${line}, ${field} gives ${unit} while ${reference} gives ${expected}. Check the units against the original Coinbase record.`,
    coinbaseMissingValuationCurrency: (line: number) =>
      `CSV line ${line} gives a subtotal or unit price without a price currency. Check the currency against the original Coinbase record.`,
    coinbaseConversionReview: (line: number) =>
      `The conversion note on CSV line ${line} does not identify both assets and quantities clearly. Compare this trade with the original Coinbase record.`,
    ambiguousIncrease: (line: number) =>
      `CSV line ${line} has multiple increase columns and a negative amount. Review the original columns and any fee.`,
    negativeIncrease: (line: number) =>
      `CSV line ${line} has a negative increase quantity. Check whether it was recorded as a positive credit and review any fee.`,
    assetLockAmbiguous: (line: number) =>
      `CSV line ${line} has multiple remarks columns and an AssetLock marker. Compare the row with the original bitFlyer record before classifying the movement or fee.`,
    assetLockReview: (line: number) =>
      `CSV line ${line} records a bitFlyer AssetLock movement. Review the ledger classification and any fee.`,
    csvLine: 'Line',
    csvColumn: (n: number) => `Column ${n}`,
    extraValues: (line: number, column: number) =>
      `CSV line ${line}, column ${column} contains a value beyond the header. Check for missing headings or unquoted commas. Compare quantities and fees with the original record.`,
    sourceUnavailable: 'Original CSV rows are unavailable for this transaction.',
    pagination: 'Transaction pages',
    firstPage: 'Back to first page',
    invalidPage: 'This transaction page link is invalid.',
    pageEmpty: 'There are no transactions on this page.',
    more: 'Show more',
    empty: 'No transactions.',
    kinds: {
      buy: 'Buy',
      sell: 'Sell',
      swap: 'Swap',
      transfer: 'Transfer between accounts',
      income: 'Received',
      fee: 'Fee',
      external_deposit: 'Deposit from outside',
      external_withdrawal: 'Withdrawal to outside',
    },
    fee: 'fee',
  },
  fixes: {
    title: 'Fix queue',
    intro:
      'Ordered by how much each item could change your tax. Fixing from the top makes your number trustworthy fastest.',
    impact: 'Impact',
    sourceOnly:
      'Transfer matches are unavailable. Only corrections for this transaction are shown.',
    sourceScope: 'Issues and corrections for this transaction',
    reviewPair: 'Review this match',
    reviewMatches: 'Review current matches',
    separateMovements: 'Were these separate transactions?',
    separateHint: (currency: string) =>
      `Record only what you know. Either correction separates this pair in the ${currency} report. The other transaction may match a different entry. You can undo the correction in its history.`,
    separateSpend: 'I sold or spent the withdrawal',
    spendScope: (currency: string) =>
      `Enter proceeds to correct only the ${currency} report. Leaving the amount blank records a spend in both USD and JPY reports using market prices where available. Zero is an explicit amount.`,
    separateDeposit: 'I know the cost basis of this deposit',
    saveBasis: 'Save deposit basis',
    matchChanged: 'The report or match has changed. No correction was saved.',
    matchUnavailable: 'Could not check this match. Nothing was saved. Try again.',
    transferScope: 'Issues and corrections for this matched transfer',
    scopeHint: (year: number) =>
      `Issues use the ${year} calculation. Corrections include the full history of the linked transactions.`,
    wholeQueue: 'Show all issues and corrections',
    noSourceIssues: 'No issues are linked to this selection in the current calculation.',
    noSourceOverrides: 'No corrections are linked to this selection.',
    sourceTypeCounts: 'Type and asset counts cover the linked issues before filters.',
    issueYear: 'Issue year',
    allYears: 'All issue years',
    clearYear: 'Clear issue year',
    yearHint: (year: number) =>
      `Year counts are before filters. Reviewing earlier issues keeps the ${year} calculation and correction history unchanged.`,
    issueType: 'Issue type',
    allTypes: 'All types',
    byAsset: 'Review issues by asset',
    allAssets: 'All assets',
    noAsset: 'No asset specified',
    byWallet: 'Balance warnings by wallet',
    balanceWallet: 'Wallet with a balance warning',
    noWallet: 'No wallet recorded',
    walletHint:
      'Wallet counts include only balance warnings before filters. Pooled shortages and older warnings may have no recorded wallet.',
    typeCounts: 'Type and asset counts include the full queue before filters.',
    allImpacts: 'All impacts',
    amountImpact: 'Nonzero estimate',
    topImpact: '10 largest estimates',
    targetImpact: '90% of estimated impact',
    reviewTarget: 'Show the fewest issues that account for at least 90% of estimated impact',
    allEstimates: (n: number) => `Show all ${n} estimates`,
    reviewOnly: 'Review only',
    allIssues: 'All issues',
    withSuggestion: 'With a suggestion',
    withoutSuggestion: 'Without a suggestion',
    noMatches: 'No issues match these filters.',
    range: (first: number, last: number, count: number, total: number, scoped = false) =>
      count === total
        ? `Showing ${first}–${last} of ${total}`
        : `Showing ${first}–${last} of ${count} matches · ${total} ${scoped ? 'linked issues' : 'in the full queue'}`,
    previous: 'Previous issues',
    next: 'Next issues',
    unknown: 'Impact unknown',
    review: 'Review',
    suggested: 'Suggested fix',
    confidence: (c: number) => `${Math.round(c * 100)}% confidence`,
    apply: 'Apply',
    orManual: 'Or enter it yourself',
    unitPrice: 'Price per unit',
    costBasis: 'Total cost basis',
    quotedAt: 'Quoted at',
    quoteSource: 'Price source',
    fxQuoteSource: 'Exchange rate source',
    acquiredAt: 'Acquired on (optional)',
    acquiredAtRequired: 'Acquired on (required)',
    receivedOn: (day: string, zone: string) => `On or before ${day} (${zone})`,
    currencyChanged:
      'The reporting currency changed. Reopen the queue and check the currency before entering the amount again.',
    wrongCurrency:
      'The currency symbol does not match the report. Enter the amount in the currency shown.',
    acquiredAfterReceipt: 'Choose the day you received the deposit or an earlier date.',
    receiptUnavailable: 'Could not check the receipt date. Nothing was saved. Please try again.',
    proceeds: 'Proceeds (optional)',
    save: 'Save',
    ownWallet: 'Moved to my own wallet',
    spent: 'Sold or spent it',
    importHistory: 'Import the missing history',
    event: 'Transaction',
    resolved: 'Your corrections',
    showSpam: (count: number) => 'Review spam decisions (' + count + ')',
    showAllCorrections: 'Show all corrections in this selection',
    spamScope:
      'Includes past decisions and undo records. Only applied spam decisions exclude a deposit.',
    spamOutcomes: 'Spam decisions by calculation status',
    decision: {
      all: 'All decisions',
      applied: 'Applied in this calculation',
      inactive: 'Inactive',
      unknown: 'Status unavailable',
    },
    noMatchingSpam: 'No spam decisions with this status in this selection.',
    noSpam: 'No spam decisions in this selection.',
    originalCorrection: 'Original correction',
    statusUnavailable: 'Status unavailable',
    matchedSourceCorrection: (id: string) =>
      `${id} is part of a matched transfer. The correction on this individual transaction was not applied.`,
    status: {
      applied: 'Applied',
      superseded: 'Replaced by a newer one',
      revoked: 'Withdrawn',
      event_not_found: 'Transaction not found',
      not_applicable: "Couldn't be applied",
    },
    invalidNote: 'Enter a text note of 2,000 characters or fewer.',
    invalidAmount: 'Enter an amount such as 1234.56. Group thousands in threes, as in 1,234.56.',
    readOnly: 'Transaction edits are disabled in this demo.',
    invalidCorrection: 'Check the correction details and submit again.',
    targetUnavailable:
      'The transaction or transfer match is no longer available. Your correction was not saved.',
    openCurrentQueue: 'Open the current Fix queue',
    note: 'Correction note',
    noteSharing: 'This note will be included in report downloads.',
    addNote: 'Add a note (optional)',
    historyUnavailable: 'Correction history could not be loaded.',
    noOverrides: 'No corrections yet.',
    empty: 'Nothing to fix.',
    spamConflict:
      'The deposit changed, already has a correction or belongs to a transfer. Review the current ledger.',
    spamTitle: 'Unsolicited deposit?',
    spamHelp:
      'Exclude only confirmed spam. This removes the deposit from valuation and holdings in both US and Japan calculations. The ledger keeps the source. Undo in correction history.',
    spamConfirm: (quantity: string, asset: string, account: string) =>
      `I confirm that ${quantity} ${asset} received in ${account} is spam.`,
    spamSave: 'Exclude as spam',
    undo: 'Undo',
    action(a: OverrideAction, reportCurrency: string, timeZone: string): string {
      const currency =
        a.type === 'revoke' || a.type === 'mark_spam'
          ? ''
          : (a.currency ?? `${reportCurrency} (original currency not recorded)`.trim());
      switch (a.type) {
        case 'mark_spam':
          return `Marked deposit of ${a.quantity} ${a.asset} in ${a.accountId} as spam`;
        case 'set_unit_price':
          return `Set ${a.asset} price to ${a.unitPrice} ${currency}`;
        case 'set_cost_basis':
          return `Set cost basis to ${a.costBasis} ${currency}${a.acquiredAt ? ` (acquired ${formatLocalDate(localDate(a.acquiredAt, timeZone))})` : ''}`;
        case 'classify_withdrawal':
          return a.as === 'own_wallet'
            ? 'Confirmed: moved to my own wallet'
            : `Confirmed: sold or spent${a.proceeds ? ` (${a.proceeds} ${currency})` : ''}`;
        case 'revoke':
          return 'Withdrew an earlier correction';
      }
    },
  },
  report: {
    title: (y: number) => `${y} report`,
    download: 'Download calculation (JSON)',
    reportId: 'Report ID',
    figures: 'Saved figures and evidence',
    partTotals: 'Form 8949 part totals',
    yenPrint: {
      title: 'Japan crypto income worksheet',
      scope:
        'Draft for review only. This worksheet cannot be filed. The saved calculation drops fractional yen from each total before subtracting expenses from revenue.',
      before: 'Total before rounding',
      whole: 'Whole yen',
      difference: 'Revenue less necessary expenses',
      taxable: 'Taxable amount',
      unavailable: 'Could not confirm the saved yen amounts and totals.',
    },
    printLedger: {
      title: 'Form 8949 ledger worksheet',
      print: 'Print or save as PDF',
      scope:
        'Draft for review only. This worksheet cannot be filed. It excludes broker box assignments and proposed basis corrections.',
      issues: 'Issues at the time of calculation',
      total: 'Part total',
      draft: 'Draft · Form 8949',
      compare: 'Compare gains by holding period',
      explain:
        'The ledger uses rounded proceeds and basis on each line. The difference is the ledger total minus the gain before rounding.',
      differences: 'Lines with a difference',
      noDifferences: 'No individual lines differ.',
      unmatchedDifferences:
        'The line differences do not add up to the part difference. The breakdown is unavailable.',
      byMagnitude:
        'Largest differences first. Each line shows gain before rounding → ledger gain. Select a line to find its gain in the ledger.',
      before: 'Gain before rounding',
      after: 'Ledger gain',
      difference: 'Difference',
      noComparison:
        'Could not match both gains before rounding to the saved disposals. Only ledger totals are shown.',
      unavailable: 'Could not confirm a complete set of saved US ledger lines and part totals.',
    },
    incomeCategory: {
      staking: 'Staking',
      mining: 'Mining',
      airdrop: 'Airdrop',
      interest: 'Interest',
      hard_fork: 'Hard fork',
      other: 'Other',
    },
    usOrdinaryIncome: 'US ordinary income before rounding',
    savedReportedIncome: 'Saved rounded reporting amount',
    taxableReceiptsByCategory: 'Taxable receipts by category',
    taxableReceiptsTotal: 'Total taxable receipts',
    savedDisposalTotals: 'Disposal totals',
    shortTerm: 'Short-term disposal totals before rounding',
    longTerm: 'Long-term disposal totals before rounding',
    savedExpenseTotal: 'Total expenses',
    sumOfLines: 'Sum of saved lines',
    totalMismatch: 'The saved total differs from the sum of its lines.',
    contributorRange: (start: number, end: number, total: number) => `${start}–${end} of ${total}`,
    firstContributors: 'First page of lines',
    lastContributors: 'Last page of lines',
    contributingLines: (count: number) => `Contributing lines (${count})`,
    figuresUnavailable: 'The evidence for this figure could not be loaded.',
    noFigures: 'This section has no saved rows.',
    backToWorksheet: 'Back to worksheet',
    backToFigures: 'Back to saved figures',
    backToTotal: 'Back to contributing lines',
    previousRows: 'Previous rows',
    nextRows: 'Next rows',
    savedRow: 'Saved row',
    savedSource: 'CSV rows at time of save',
    correctionSourceRole: {
      direct: 'Direct correction',
      withdrawal: 'Transfer withdrawal',
      deposit: 'Transfer deposit',
    },
    sourceTransaction: 'Source transaction',
    downloadSource: 'Download archived CSV rows (JSON)',
    savedDownloadVerificationError:
      'The saved calculation could not be verified against the selected report ID.',
    verifyCorrectionSourceFiles:
      'Save both JSON files in one folder. From the project root, set files to that folder and csv to your original CSV to check the archived rows for this correction.',
    downloadCorrectionReport: 'Download the saved calculation for this correction (JSON)',
    verifyOffline: 'Verify the evidence offline',
    downloadVerificationReport: 'Download the saved calculation for this figure (JSON)',
    verifyOfflineFiles:
      'This command checks the evidence for your selected figure and the original CSV. Save both JSON files in the same folder. From the project root, set files to that folder and csv to the original CSV path, then run the check.',
    downloadSourceScope:
      'The file includes CSV rows for the selected transaction and lists the transactions behind this figure.',
    currentEvent: 'Current transaction',
    withdrawalRecord: 'Withdrawal record',
    savedCorrections: 'Saved corrections',
    correctionsForSource:
      'This list covers the transaction and its matched transfer, including undos and corrections that did not affect the calculation.',
    clearCorrectionSource: 'Clear transaction filter',
    correctionScope:
      'These corrections cover transactions in the report year as they stood when saved. Choose a correction to see its note and any archived CSV rows.',
    correctionGroups: {
      all: 'All corrections',
      unrecorded: 'Applied without a recorded currency',
      excluded: 'Excluded for a different currency',
      spam: 'Spam decisions applied when saved',
      inactiveSpam: 'Other spam decisions',
    },
    savedSpamScope:
      'These counts include flags only. Open a flag to inspect a linked undo. Other decisions include flags whose saved status could not be verified.',
    checkCorrectionCurrency:
      'Some amounts used the report currency because their original currency was not recorded. Check them against the original transactions.',
    correctionPages: 'Correction pages',
    correctionDetails: 'Correction details',
    hideCorrections: 'Hide correction list',
    linkedCorrections: 'Corrections linked to these CSV rows',
    correctionId: 'Correction ID',
    lookupCorrection: 'Correction ID from overrides.csv',
    findCorrectionRows: 'Find CSV rows',
    showCorrectionSources: 'Show all correction sources',
    missingLegRows: 'No archived CSV rows',
    noCorrectionRows: 'This report has no archived CSV rows for that correction ID.',
    correctionSources: 'Original CSV rows for corrections',
    sourceError: 'The archived CSV rows could not be loaded.',
    unroundedDisposal: 'Underlying disposal before rounding',
    feeExpenses: 'Expenses',
    lotRows: 'Lots',
    yearEndQuantity: 'Year-end quantity',
    reductions: 'What reduced this lot',
    lotStart: 'Original balance',
    lotRemaining: 'Balance after this event',
    lotActions: { sale: 'Sale', swap: 'Swap', spend: 'Payment', fee: 'Fee', transfer: 'Transfer' },
    yearEndCostBasis: 'Year-end cost basis',
    archivedRules: 'Rule pack',
    accountantPackage: 'Download accountant package (ZIP)',
    archive: 'Save this report',
    history: 'Saved reports',
    savedAt: 'Saved at',
    missingReportZone: 'Time zone unavailable',
    downloadSaved: 'Download JSON',
    localCopy: {
      title: 'Check a local JSON copy',
      hint: 'Choose the downloaded JSON or calculation.json from the accountant ZIP. Your browser fetches the verified report and compares it here. Your file stays on this device.',
      pick: 'Local JSON file',
      package: {
        title: 'Check an accountant ZIP',
        hint: 'Choose the standard ZIP without broker originals. Your browser downloads a fresh package for this saved report and compares every byte. Your file stays on this device.',
        pick: 'Standard accountant ZIP',
      },
      originals: {
        title: 'Check a ZIP with broker originals',
        hint: 'Choose the package that includes the original broker CSVs. Your browser downloads another copy with those originals for comparison. Your file stays on this device.',
        pick: 'Accountant ZIP with broker originals',
      },
      zipMatch:
        'Exact match with the current package for this saved report. This does not check tax accuracy.',
      zipDifferent:
        'The ZIP differs. Check the report and package type. Older exports and repacked files can differ even when the figures match.',
      worksheets: {
        title: 'Check worksheet CSVs',
        hint: 'Extract the accountant ZIP and select all the files below that it contains. Your browser fetches the verified calculation and compares the CSVs here. Your files stay on this device.',
        pick: 'Worksheet and subtotal CSV files',
      },
      unsupported: 'Select only the listed CSVs and keep their original filenames.',
      unavailable: 'This saved calculation has no worksheet CSVs to check.',
      allMatch:
        'All expected worksheet CSVs match exactly. Other files and tax accuracy were not checked.',
      review: 'Review the results below, then reselect the full set of worksheet files.',
      same: 'Exact match',
      changed: 'Contents differ',
      missing: 'Missing from selection',
      duplicate: 'Duplicate filename',
      extra: 'Unexpected for this report',
      clearFiles: 'Clear files',
      pending: 'Checking the file…',
      match: 'Exact byte match with the saved calculation. This does not check tax accuracy.',
      different:
        'The file differs from the saved calculation. Even spacing or line breaks can change the result.',
      failed: 'Could not complete the check. Check your file and connection, then try again.',
      clear: 'Clear file',
    },
    savedPackageError:
      'Could not create the accountant package. Return to Saved reports to check availability.',
    savedPackageVerificationError:
      'The saved report could not be verified against its ID and contents. An accountant package could not be created.',
    savedPackageSourceError:
      'A broker statement named by this saved report could not be confirmed. Return to Saved reports to download the original JSON.',

    preview: 'Compare with current calculation',
    previewTitle: 'Review a recalculation before saving',
    previewAfter: 'Current calculation',
    issueComparison: 'Fix queue comparison',
    archivedQueue: 'Saved fix queue',
    archivedScope:
      'This queue uses the original report order. It does not reflect later corrections.',
    archivedEmpty: 'No issues were recorded in this calculation.',
    archivedError: 'This saved issue could not be verified. Check the report and rank.',
    issuePosition: (rank: number, total: number) => `Issue ${rank} of ${total}`,
    issueRank: 'Issue rank',
    viewIssue: 'Show issue',
    issueNext: 'Next issue',
    issuePrev: 'Previous issue',
    issueKnown: 'Estimated impact',
    backToIssue: 'Back to compared issue',
    issueChangedRows: 'Inspect affected issues',
    issueSample:
      'Up to 10 new issues or changes in impact availability in the second queue, then up to 10 issues found only in the first. Open a saved rank to check the recorded details.',
    issueEventMissing: 'No transaction is recorded for this issue.',
    issueNoSource: 'No archived CSV rows could be verified for this transaction.',
    issueSourcePosition: (index: number, total: number) => `Source ${index} of ${total}`,
    issueTransfer: 'Matched transfer',
    issueSourcePrev: 'Previous source',
    issueSourceNext: 'Next source',
    issueSource: 'Check archived CSV rows',
    verifyIssueFiles:
      'Download the rows and verified report. Put both files and the unchanged original CSV (original.csv) in Downloads. Run this command from the project root. It checks the selected rank, transaction and original rows. Keep the command separately from the files.',
    issuePresence: (left: number, both: number, right: number) =>
      `Before only ${left} · Both ${both} · After only ${right}`,
    issueUnknown: (left: number, right: number) =>
      `Unknown impact (before → after) ${left} → ${right}`,
    issueTransitions: (known: number, unknown: number) =>
      `Among issues in both reports, impact became known for ${known} and unknown for ${unknown}.`,
    issueCaution:
      'An issue missing from the second report may still need attention. Check the calculation scope and inputs.',
    comparisonPeriods: 'Each amount uses the country, tax year and time zone shown on its report.',
    periodChanged:
      'These reports cover different jurisdictions or tax years. Check the scope before comparing amounts.',
    zoneChanged:
      'The reporting time zone changed. Transactions near midnight may fall on a different day or in a different tax year.',
    currencyChanged:
      'The reporting currencies differ. These amounts have not been converted to a common currency.',
    previewScope: 'Select the jurisdiction and tax year of the saved report in Settings.',
    previewStale:
      'The calculation changed while you were reviewing it. Restart to see the latest changes.',
    restartPreview: 'Restart comparison',
    previewError: 'Could not compare the current calculation with the saved report.',
    backToOutcome: 'Back to compared correction',
    backToChange: 'Back to compared amount',
    compareTitle: 'Compare saved reports',
    chooseBefore: 'Use as the before report',
    chooseAfter: 'Compare with this report',
    backToSelection: 'Back to report selection',
    beforeReport: 'Before report',
    unavailableBaseline: 'The before report is unavailable. Choose another saved report.',
    afterReport: 'After report',
    inputsChanged: 'Changed inputs',
    outcomeTitle: 'Correction outcomes',
    outcomeScope:
      'Matches correction and transaction IDs across all recorded years. Changes to notes or list order do not count.',
    outcomeCounts: (added: number, removed: number, changed: number) =>
      `After only ${added} · Before only ${removed} · ${changed} with a different status or reason`,
    outcomesSame: 'All correction statuses and reasons match.',
    showOutcomes: (shown: number, total: number) => `View differences (${shown} of ${total})`,
    allOutcomes: 'Download all changes as JSON to see the full list.',
    previewOutcomes:
      'To download every difference, save this calculation and compare the two saved reports.',
    unchangedInputs: 'No input fingerprints changed.',
    changedOutputs: (count: number) => `Changed output values (${count})`,
    noChanges: 'The output values are identical.',
    changeNumber: (total: number) => 'Change number (1–' + total + ')',
    goToChange: 'Go to change',
    changeMissing: 'There is no change with this number.',
    firstChanges: 'Go to the first page of changes',
    changedOutputRange: (first: number, last: number, total: number) =>
      `Changed output values (${first === last ? first : first + '–' + last} of ${total})`,
    lastChanges: 'Go to the last page of changes',
    noPage: 'No changes on this page.',
    comparisonError: 'Could not retrieve and verify both saved reports.',
    downloadPreview: 'Download all preview changes (JSON)',
    previewDownloadUnsupported:
      'The API could not confirm a complete preview file. Return to the preview to review changes by page.',
    verifyComparison: 'Verify the comparison offline',
    verifyComparisonFiles:
      'Download both calculations using the report IDs above and save all changes. Check the IDs against your own records. Adjust the folder or filenames if needed and run from the repository root. A match prints both IDs and counts for the entire comparison.',
    downloadComparison: 'Download all changes (JSON)',
    comparisonDownloadError:
      'The complete comparison could not be downloaded. Go back to Saved reports and open the two reports again.',
    comparisonDownloadUnsupported:
      'The API did not confirm a complete comparison file. Use your browser’s Back button to continue reviewing the changes page by page.',
    swap: 'Reverse comparison',
    path: 'Report field (JSON Pointer)',
    recordFields: (n: number) => `View record (${n} ${n === 1 ? 'field' : 'fields'})`,
    listItems: (n: number) => `View list (${n} ${n === 1 ? 'item' : 'items'})`,
    beforeValue: 'Before',
    afterValue: 'After',
    yenChangesHere: 'Yen changes on this page',
    backToYenChanges: 'Back to yen changes',
    usChangesHere: 'USD changes on this page',
    backToUSChanges: 'Back to USD changes',
    usTerm: { shortTerm: 'Short-term', longTerm: 'Long-term' },
    ordinaryIncome: 'Ordinary income',
    beforeRounding: 'Before rounding',
    afterRounding: 'After rounding',
    afterMinusBefore: 'After minus before',
    absent: 'Absent',
    previousChanges: 'Previous changes',
    nextChanges: 'Next changes',
    inputs: {
      ledger: 'Ledger',
      overrides: 'Corrections',
      prices: 'Prices',
      openingPositions: 'Opening balances',
      settings: 'Settings',
      brokerEvidence: 'Broker evidence',
    },
    savedCountry: 'Jurisdiction',
    savedYear: 'Tax year',
    savedOrder: 'Sort by',
    byReportId: 'Report ID',
    newestSaved: 'Newest saved first',
    oldestSaved: 'Oldest saved first',
    resetSavedSearch: 'Reset filters and order',
    allCountries: 'All jurisdictions',
    allYears: 'All years',
    filterSaved: 'Filter reports',
    clearSavedFilters: 'Clear filters',
    invalidSavedFilters:
      'Choose a listed jurisdiction and sort order. Enter a year from 2009 to 2100 or leave it blank.',
    unconfirmedFilters:
      'The archive could not confirm the filters or sort order. Reset the search to see all reports.',
    noFilteredReports: 'No saved reports match these filters.',
    noSaved: 'No saved reports yet.',
    firstSaved: 'First page',
    clearBefore: 'Clear before report',
    previousSaved: 'Previous 50 reports',
    nextSaved: 'Next 50 reports',
    changed: 'This calculation has changed. Review the current report before saving.',
    archiveError: 'Could not access the saved reports.',
    archiveDemo: 'Connect the API to save and retrieve reports.',
    packageError: 'Could not create the ZIP. Please try again.',
    legacyDownload: 'This older report has no verification ID.',
    matchedTransfers: 'Matched account transfers across the ledger',
    previousTransfers: 'Previous transfers',
    nextTransfers: 'Next transfers',
    withdrawal: 'Withdrawal',
    deposit: 'Deposit',
    inferredFee: 'Fee inferred from the difference',
    outsideMatchYear: 'Both transactions fall outside the report year.',
    missingMatchEvidence: 'This report contains only the source transaction IDs.',
    ledgerLines: 'Form 8949 ledger lines',
    ledgerPart: 'Part',
    ledgerDescription: 'Asset sold (link to disposal)',
    shortPart: 'Part I (short-term)',
    longPart: 'Part II (long-term)',
    returnFigures: () => 'Figures for your return',
    disposals: 'Disposals (sales, swaps, fees paid in crypto)',
    income: 'Crypto received (staking, airdrops, …)',
    holdings: 'Holdings at year end',
    openLots: (asset: string, wallet: string, count: number) =>
      `${asset} in ${wallet} · ${count} open ${count === 1 ? 'lot' : 'lots'}`,
    allWallets: 'All wallets',
    holdingsHistory:
      'Select an asset to see transactions through the end of this report year. Check opening balances and corrections separately.',
    asset: 'Asset',
    account: 'Account',
    disposedAt: 'Disposed',
    proceeds: 'Proceeds',
    costBasis: 'Cost basis',
    gain: 'Gain',
    term: 'Term',
    short: 'Short',
    long: 'Long',
    why: 'Why this basis',
    priceSource: 'Valuation source',
    savedNetProceeds: 'Form 8949 proceeds are rounded after subtracting selling costs.',
    savedScope: 'Saved report',
    savedGrossProceeds: 'Gross proceeds',
    savedSourceUnavailable: 'No usable valuation source in this saved record.',
    sellingCosts: 'Selling costs',
    receivedAt: 'Received',
    value: 'Value',
    taxable: 'Taxable',
    quantity: 'Quantity',
    averageCost: (m: string) => `Average cost (${m})`,
    poolBeforeSale: 'Units and cost immediately before disposal',
    openingPool: 'Opening units and cost',
    acquiredInYear: 'Units and cost acquired during the year',
    annualUnitCost: 'Annual average cost per unit',
    acquiredThrough: (at: string) => `Units and cost acquired this year through ${at}`,
    previewUnitCost: 'Average cost per unit at the proposed sale time',
    allocatedBasis: 'Disposed units and allocated basis',
    lotHistory: 'Cost basis history',
    backToReport: 'Back to report',
    basisChanged:
      'This link does not match the current cost basis calculation. Reopen the history from the report.',
    disposalMissing: 'This disposal could not be found in the current report.',
    noIndividualLot: 'This disposal has no individual lot in the current report.',
    lotTrail: 'Lots from acquisition to the disposing account',
    disposedQuantity: 'Quantity disposed',
    originalLotQuantity: 'Quantity when lot was created',
    originalLotBasis: 'Cost basis when lot was created',
    lotOrigin: 'Origin',
    incompleteLotHistory: 'Part of the lot history could not be verified.',
    acquiredAt: 'Date acquired',
    noLinkedEvent: 'No linked transaction',
    transferredLot: (date: string) => `Transferred lot (acquired ${date})`,
    lotFrom: (origin: string, date: string) => `Lot from ${origin} on ${date}`,
    shortfall: 'Not in your history: cost basis 0',
    rules: 'Rules applied',
    origins: {
      purchase: 'purchase',
      swap: 'swap',
      income: 'income',
      external_deposit: 'deposit',
      opening_position: 'opening balance',
      transfer: 'transfer',
      shortfall: 'missing history',
    },
    meta: (pack: string, engine: string, tz: string) => `Rules ${pack} · engine ${engine} · ${tz}`,
    none: 'None.',
    draft: 'draft',
  },
  settings: {
    title: 'Settings',
    jurisdiction: 'Country you file in',
    taxYear: 'Tax year',
    method: 'Cost-basis method',
    methodNote:
      'In Japan the total average method applies unless you file a notice to use moving average.',
    timeZone: 'Time zone',
    timeZoneNote: (fallback: string) =>
      `Used to date your transactions (tax year, holding period). Leave empty for ${fallback}.`,
    language: 'Language',
    save: 'Save',
    backend: 'Backend',
    backendDemo: 'Demo (built-in sample data)',
    backendApi: 'svdt API',
  },
  issue(i: IssueDescription, _fmt: (v: string) => string, view?: 'preview'): string {
    if (view === 'preview' && !i.params && i.kind === 'missing_acquisition_date')
      return 'The acquisition date for a deposit is unknown. If this sale uses those units, their holding period is unknown.';
    if (i.kind === 'invalid_override' && i.params?.['overrideId'] && i.params['eventId']) {
      return `Correction ${i.params['overrideId']} could not be applied to transaction ${i.params['eventId']}. ${correctionReason('en', i.params['reason'])}`;
    }
    return i.message;
  },
  suggestion(i: Issue, currency: string, hasQuoteTime: boolean): string | null {
    const proposal = i.suggestedResolution;
    const action = proposal?.override.action;
    if (
      action?.type === 'set_unit_price' &&
      proposal?.referenceQuote &&
      proposal.referenceQuote.asset !== action.asset
    )
      return `Use ${action.unitPrice} ${currency} per ${action.asset}, derived from the nearest exchange rate.`;
    if (hasQuoteTime && action?.type === 'set_unit_price')
      return `Use ${action.unitPrice} ${currency} per ${action.asset}, the nearest known price.`;
    return i.suggestedResolution?.message ?? null;
  },
};

export function t(lang: Lang): Dict {
  return lang === 'en' ? en : ja;
}
