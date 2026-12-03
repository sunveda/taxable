import type { Issue, Jurisdiction, Method, OverrideAction } from './api-types';

/** UI text in Japanese (default; first launch market) and English. */
export type Lang = 'ja' | 'en';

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
  demoBanner:
    'デモモード：サンプルデータで動作しています。取り込んだデータはサーバー再起動で消えます。',
  disclaimer:
    '税制ルールは税理士による確認前の下書きです。本サービスの結果は税務上の助言ではありません。',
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
    usShort: '短期譲渡益',
    usLong: '長期譲渡益',
    usIncome: '所得（ステーキング等）',
    revenue: '収入金額',
    expenses: '必要経費',
    disposals: '譲渡による所得',
    income: '受取による所得',
    feeExpenses: '経費（手数料）',
    lossNote: '損失は他の所得と相殺できないため、課税対象額は0円になります。',
    uncertainty: '未解決の要確認項目による変動幅',
    upTo: (v: string) => `最大 ${v}`,
    unknownCount: (n: number) => `影響額不明 ${n}件`,
    allClear: '要確認の項目はありません。',
    topFixes: '影響の大きい要確認項目',
    seeAll: 'すべて見る',
    data: 'データ',
    accounts: (n: number) => `口座 ${n}`,
    events: (n: number) => `取り込んだ行 ${n}件`,
    importMore: '取引履歴を取り込む',
    noData: 'まだ取引がありません。取引所の履歴CSVを取り込んでください。',
  },
  importPage: {
    title: '取引履歴の取り込み',
    intro:
      '取引所からダウンロードしたCSVファイルを選んでください。形式は自動で判別します。同じファイルを再度取り込んでも重複しません。',
    file: 'CSVファイル',
    account: '口座名',
    accountHint: '例: bitflyer, coincheck, wallet',
    format: '形式',
    auto: '自動判別',
    unverified: '未検証',
    submit: '取り込む',
    submitting: '取り込み中…',
    result: '取り込み結果',
    rows: (n: number) => `${n}行`,
    imported: (n: number) => `取り込み ${n}件`,
    skipped: (n: number) => `スキップ ${n}件`,
    conflicts: (n: number) => `別の口座と重複したため未登録 ${n}件`,
    warnings: '注意が必要な行',
    line: (n: number | null) => (n === null ? 'ファイル全体' : `${n}行目`),
    history: '取り込み履歴',
    noHistory: 'まだ取り込みはありません。',
    unverifiedNote:
      'この形式は実際のエクスポートでの検証前です。結果を取引所の記録と照らし合わせてください。',
    errors: {
      noFile: 'ファイルを選んでください。',
      badAccount: '口座名は英数字・ドット・ハイフン・下線（64文字以内）で入力してください。',
      tooLarge: 'ファイルが大きすぎます（4MBまで）。',
      unknownFormat:
        '対応していない形式です。svdt標準CSV形式に変換してから取り込んでください（docs/spec/canonical-csv.md）。',
      unclosedQuote: '引用符が閉じていません。CSVを修正してから、もう一度取り込んでください。',
      generic: '取り込みに失敗しました。',
    },
  },
  tx: {
    schema: 'JSONスキーマ',
    exportAll: '全期間の取引履歴を保存',
    exportMatching: '絞り込んだ取引を保存',
    matchingJson: '該当する取引（JSON）',
    matchingCsv: '該当する取引（CSV）',
    downloadJson: '全取引（JSON）',
    downloadCsv: '全取引（CSV）',
    title: '取引一覧',
    allKinds: 'すべての種類',
    trade: '売買・交換',
    filter: '絞り込む',
    clearFilters: '条件を解除',
    noMatches: 'このページに条件に一致する取引はありません。',
    backToResults: '絞り込み結果に戻る',
    date: '日時',
    account: '口座',
    type: '種類',
    detail: '内容',
    source: '取込元',
    all: 'すべての取引',
    missing: '取込元の取引が見つかりませんでした。',
    sourceLines: (lines: string) => `${lines} 行目`,
    originalRows: '元のCSV行',
    csvLine: '行番号',
    csvColumn: (n: number) => `列 ${n}`,
    sourceUnavailable: 'この取引に対応する元のCSV行を表示できません。',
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
    unknown: '影響額不明',
    review: '確認のみ',
    suggested: 'おすすめの解決方法',
    confidence: (c: number) => `確からしさ ${Math.round(c * 100)}%`,
    apply: 'この内容で解決',
    orManual: 'または自分で入力',
    unitPrice: '単価（1単位あたり）',
    costBasis: '取得価額（合計）',
    acquiredAt: '取得日（任意）',
    proceeds: '売却・支払額（任意）',
    save: '保存',
    ownWallet: '自分のウォレットへの移動',
    spent: '売却・支払いに使った',
    importHistory: '不足している取引履歴を取り込む',
    event: '対象の取引',
    resolved: '解決済みの修正',
    status: {
      applied: '適用中',
      superseded: '新しい修正で置き換え',
      revoked: '取り消し済み',
      event_not_found: '対象の取引が見つかりません',
      not_applicable: '適用できません',
    } as Record<string, string>,
    invalidNote: 'メモは2,000文字以内のテキストで入力してください。',
    invalidCorrection: '修正内容を確認して、もう一度送信してください。',
    note: '修正メモ',
    noteSharing: 'このメモはダウンロードしたレポートに含まれます。',
    addNote: 'メモを追加（任意）',
    historyUnavailable: '修正履歴を読み込めませんでした。',
    noOverrides: 'まだ修正はありません。',
    empty: '要確認の項目はありません。',
    undo: '取り消す',
    action(a: OverrideAction, currency: string): string {
      switch (a.type) {
        case 'set_unit_price':
          return `${a.asset} の単価を ${a.unitPrice} ${currency} に設定`;
        case 'set_cost_basis':
          return `取得価額を ${a.costBasis} ${currency} に設定${a.acquiredAt ? `（取得日 ${a.acquiredAt.slice(0, 10)}）` : ''}`;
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
    contributingLines: (count: number) => `合計の算出に使った明細（${count}件）`,
    figuresUnavailable: 'この数値の根拠を読み込めませんでした。',
    noFigures: 'この区分には明細がありません。',
    backToFigures: '保存した数値の一覧に戻る',
    backToTotal: '合計の明細に戻る',
    previousRows: '前の明細',
    nextRows: '次の明細',
    savedRow: '保存された明細',
    savedSource: '保存時のCSV行',
    currentEvent: '現在の取引',
    sourceError: '保存時のCSV行を取得できませんでした。',
    unroundedDisposal: '丸め前の譲渡明細',
    feeExpenses: '経費',
    lotRows: 'ロット',
    archivedRules: 'ルール集',
    accountantPackage: '税理士向け資料をダウンロード（ZIP）',
    archive: '表示中のレポートを保存',
    history: '保存済みレポート',
    savedAt: '保存日時',
    downloadSaved: 'ダウンロード（JSON）',
    savedPackageError:
      '税理士向け資料を作成できませんでした。保存済みレポートに戻り、利用状況を確認してください。',
    savedPackageVerificationError:
      '保存済みレポートのIDと内容を検証できなかったため、税理士向け資料を作成できませんでした。',
    savedPackageSourceError:
      'この保存済みレポートで使用した証券会社の明細を確認できませんでした。保存済みレポートに戻ると、元のJSONをダウンロードできます。',

    preview: '現在の計算と比較',
    previewTitle: '保存前に再計算の差分を確認',
    previewAfter: '現在の計算',
    previewScope: '保存済みレポートと同じ国・対象年を設定してください。',
    previewStale: '確認中に計算結果が変わりました。最新の結果で比較をやり直してください。',
    restartPreview: '比較をやり直す',
    previewError: '現在の計算と保存済みレポートを比較できませんでした。',
    compareTitle: '保存済みレポートの比較',
    chooseBefore: '比較元に選ぶ',
    chooseAfter: 'このレポートと比較',
    beforeReport: '比較元のレポート',
    afterReport: '比較先のレポート',
    inputsChanged: '変更された入力項目',
    unchangedInputs: '入力項目のハッシュ値に変更はありません。',
    changedOutputs: (count: number) => `変更された出力値（${count}件）`,
    noChanges: '出力値はすべて一致しています。',
    changedOutputRange: (first: number, last: number, total: number) =>
      `変更された出力値（全${total}件のうち${first === last ? first : first + '〜' + last}件目）`,
    lastChanges: '最後の変更ページへ',
    noPage: 'このページに変更項目はありません。',
    comparisonError: '両方の保存済みレポートを取得して検証できませんでした。',
    downloadPreview: 'プレビューの変更項目をすべてダウンロード（JSON）',
    previewDownloadUnsupported:
      'プレビュー全体のファイルを確認できませんでした。プレビューに戻るとページごとに変更項目を確認できます。',
    downloadComparison: 'すべての差分をダウンロード（JSON）',
    comparisonDownloadError:
      '差分ファイルをダウンロードできませんでした。保存済みレポートに戻り、比較する2件をもう一度開いてください。',
    comparisonDownloadUnsupported:
      'APIから完全な差分ファイルを取得できませんでした。ブラウザーの戻るボタンで比較画面に戻ると、ページごとに差分を確認できます。',
    swap: '比較の向きを入れ替える',
    path: 'レポート内の位置（JSON Pointer）',
    beforeValue: '変更前',
    afterValue: '変更後',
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
    noSaved: '保存済みのレポートはありません。',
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
        return `修正を取引（${p['eventId']}）に適用できませんでした（${p['reason']}）。`;
      case 'opening_position_mismatch':
        return `申告した期首残高（${p['declared']}）が履歴上の保有量（${p['held']}）と一致しません。`;
      case 'basis_currency_mismatch':
        return `入庫分の取得価額は ${p['currency']} 建てで、計算に使う通貨と異なるため、取得価額は不明として扱います。`;
      case 'opening_position_order':
        return `${i.asset} の期首残高（${p['asOf']}）より前に取引があります。平均取得原価の計算では、この残高を追加取得として扱います。`;
      default:
        return i.message + (i.impactKnown && i.impact ? ` (${fmt(i.impact.max)})` : '');
    }
  },
  suggestion(i: Issue, currency: string): string | null {
    const s = i.suggestedResolution;
    if (!s) return null;
    const a = s.override.action;
    if (a.type === 'set_unit_price') {
      return `最も近い時点の価格 ${a.unitPrice} ${currency}/${a.asset} を使う（${s.params['quotedAt']?.slice(0, 10) ?? ''}時点）`;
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
  demoBanner:
    'Demo mode: running on sample data. Anything you import is lost when the server restarts.',
  disclaimer: 'Tax rules are drafts pending professional review. Results are not tax advice.',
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
    usShort: 'Short-term gain',
    usLong: 'Long-term gain',
    usIncome: 'Ordinary income (staking etc.)',
    revenue: 'Revenue (収入金額)',
    expenses: 'Necessary expenses (必要経費)',
    disposals: 'From disposals',
    income: 'From crypto received',
    feeExpenses: 'Fee expenses',
    lossNote: "A loss can't offset other income, so the taxable amount is ¥0.",
    uncertainty: 'Could still change by',
    upTo: (v: string) => `up to ${v}`,
    unknownCount: (n: number) => `${n} with unknown impact`,
    allClear: 'Nothing left to review.',
    topFixes: 'Biggest open items',
    seeAll: 'See all',
    data: 'Data',
    accounts: (n: number) => `${n} accounts`,
    events: (n: number) => `${n} rows imported`,
    importMore: 'Import history',
    noData: 'No transactions yet. Import a CSV export from your exchange.',
  },
  importPage: {
    title: 'Import history',
    intro:
      'Choose a CSV file exported from your exchange. The format is detected automatically, and importing the same file again never creates duplicates.',
    file: 'CSV file',
    account: 'Account name',
    accountHint: 'e.g. bitflyer, coincheck, wallet',
    format: 'Format',
    auto: 'Detect automatically',
    unverified: 'unverified',
    submit: 'Import',
    submitting: 'Importing…',
    result: 'Result',
    rows: (n: number) => `${n} rows`,
    imported: (n: number) => `${n} imported`,
    skipped: (n: number) => `${n} skipped`,
    conflicts: (n: number) => `${n} not saved: id already used by another account`,
    warnings: 'Rows that need attention',
    line: (n: number | null) => (n === null ? 'File' : `Line ${n}`),
    history: 'Past imports',
    noHistory: 'No imports yet.',
    unverifiedNote:
      "This format hasn't been checked against real exports yet. Compare the result with your exchange's records.",
    errors: {
      noFile: 'Choose a file.',
      badAccount: 'Use letters, digits, dots, hyphens or underscores (up to 64).',
      tooLarge: 'The file is too large (4 MB maximum).',
      unknownFormat:
        'Unrecognized format. Convert it to the svdt canonical CSV first (docs/spec/canonical-csv.md).',
      unclosedQuote:
        'A quoted field is missing its closing quote. Correct the CSV and upload it again.',
      generic: 'The import failed.',
    },
  },
  tx: {
    schema: 'JSON schema',
    exportAll: 'Download the full ledger',
    exportMatching: 'Download matching transactions',
    matchingJson: 'Matching transactions (JSON)',
    matchingCsv: 'Matching transactions (CSV)',
    downloadJson: 'All transactions (JSON)',
    downloadCsv: 'All transactions (CSV)',
    title: 'Transactions',
    allKinds: 'All types',
    trade: 'Trade (buy, sell or swap)',
    filter: 'Apply filters',
    clearFilters: 'Clear filters',
    noMatches: 'No matching transactions on this page.',
    backToResults: 'Back to filtered transactions',
    date: 'Date',
    account: 'Account',
    type: 'Type',
    detail: 'Details',
    source: 'Source',
    all: 'All transactions',
    missing: 'This source transaction could not be found.',
    sourceLines: (lines: string) => `Line${lines.includes(',') ? 's' : ''} ${lines}`,
    originalRows: 'Original CSV rows',
    csvLine: 'Line',
    csvColumn: (n: number) => `Column ${n}`,
    sourceUnavailable: 'Original CSV rows are unavailable for this transaction.',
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
    unknown: 'Impact unknown',
    review: 'Review',
    suggested: 'Suggested fix',
    confidence: (c: number) => `${Math.round(c * 100)}% confidence`,
    apply: 'Apply',
    orManual: 'Or enter it yourself',
    unitPrice: 'Price per unit',
    costBasis: 'Total cost basis',
    acquiredAt: 'Acquired on (optional)',
    proceeds: 'Proceeds (optional)',
    save: 'Save',
    ownWallet: 'Moved to my own wallet',
    spent: 'Sold or spent it',
    importHistory: 'Import the missing history',
    event: 'Transaction',
    resolved: 'Your corrections',
    status: {
      applied: 'Applied',
      superseded: 'Replaced by a newer one',
      revoked: 'Withdrawn',
      event_not_found: 'Transaction not found',
      not_applicable: "Couldn't be applied",
    },
    invalidNote: 'Enter a text note of 2,000 characters or fewer.',
    invalidCorrection: 'Check the correction details and submit again.',
    note: 'Correction note',
    noteSharing: 'This note will be included in report downloads.',
    addNote: 'Add a note (optional)',
    historyUnavailable: 'Correction history could not be loaded.',
    noOverrides: 'No corrections yet.',
    empty: 'Nothing to fix.',
    undo: 'Undo',
    action(a: OverrideAction, currency: string): string {
      switch (a.type) {
        case 'set_unit_price':
          return `Set ${a.asset} price to ${a.unitPrice} ${currency}`;
        case 'set_cost_basis':
          return `Set cost basis to ${a.costBasis} ${currency}${a.acquiredAt ? ` (acquired ${a.acquiredAt.slice(0, 10)})` : ''}`;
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
    contributingLines: (count: number) => `Contributing lines (${count})`,
    figuresUnavailable: 'The evidence for this figure could not be loaded.',
    noFigures: 'This section has no saved rows.',
    backToFigures: 'Back to saved figures',
    backToTotal: 'Back to contributing lines',
    previousRows: 'Previous rows',
    nextRows: 'Next rows',
    savedRow: 'Saved row',
    savedSource: 'CSV rows at time of save',
    currentEvent: 'Current transaction',
    sourceError: 'The archived CSV rows could not be loaded.',
    unroundedDisposal: 'Underlying disposal before rounding',
    feeExpenses: 'Expenses',
    lotRows: 'Lots',
    archivedRules: 'Rule pack',
    accountantPackage: 'Download accountant package (ZIP)',
    archive: 'Save this report',
    history: 'Saved reports',
    savedAt: 'Saved at',
    downloadSaved: 'Download JSON',
    savedPackageError:
      'Could not create the accountant package. Return to Saved reports to check availability.',
    savedPackageVerificationError:
      'The saved report could not be verified against its ID and contents. An accountant package could not be created.',
    savedPackageSourceError:
      'A broker statement named by this saved report could not be confirmed. Return to Saved reports to download the original JSON.',

    preview: 'Compare with current calculation',
    previewTitle: 'Review a recalculation before saving',
    previewAfter: 'Current calculation',
    previewScope: 'Select the jurisdiction and tax year of the saved report in Settings.',
    previewStale:
      'The calculation changed while you were reviewing it. Restart to see the latest changes.',
    restartPreview: 'Restart comparison',
    previewError: 'Could not compare the current calculation with the saved report.',
    compareTitle: 'Compare saved reports',
    chooseBefore: 'Use as the before report',
    chooseAfter: 'Compare with this report',
    beforeReport: 'Before report',
    afterReport: 'After report',
    inputsChanged: 'Changed inputs',
    unchangedInputs: 'No input fingerprints changed.',
    changedOutputs: (count: number) => `Changed output values (${count})`,
    noChanges: 'The output values are identical.',
    changedOutputRange: (first: number, last: number, total: number) =>
      `Changed output values (${first === last ? first : first + '–' + last} of ${total})`,
    lastChanges: 'Go to the last page of changes',
    noPage: 'No changes on this page.',
    comparisonError: 'Could not retrieve and verify both saved reports.',
    downloadPreview: 'Download all preview changes (JSON)',
    previewDownloadUnsupported:
      'The API could not confirm a complete preview file. Return to the preview to review changes by page.',
    downloadComparison: 'Download all changes (JSON)',
    comparisonDownloadError:
      'The complete comparison could not be downloaded. Go back to Saved reports and open the two reports again.',
    comparisonDownloadUnsupported:
      'The API did not confirm a complete comparison file. Use your browser’s Back button to continue reviewing the changes page by page.',
    swap: 'Reverse comparison',
    path: 'Report field (JSON Pointer)',
    beforeValue: 'Before',
    afterValue: 'After',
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
    noSaved: 'No saved reports yet.',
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
    return i.message;
  },
  suggestion(i: Issue): string | null {
    return i.suggestedResolution?.message ?? null;
  },
};

export function t(lang: Lang): Dict {
  return lang === 'en' ? en : ja;
}
