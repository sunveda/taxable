import type { Lang } from '../../../lib/i18n';

export const copy = (lang: Lang) =>
  lang === 'ja'
    ? {
        title: '売却・交換ロットの個別指定',
        back: 'レポートに戻る',
        reuse: '以前のロット指定を引き継ぐ',
        replay: '保存したロット指定で再計算',
        standard: '通常の計算と比較',
        exclusion: '現在の計算には、保存したロット指定が適用されていません。',
        replayInfo:
          '保存したロット指定をすべて現在の取引履歴に適用しました。その他の計算条件は現在の設定に従います。',
        replayError:
          '保存したロット指定を確認できませんでした。米国、同じ対象年とタイムゾーンを設定し、取引履歴を確認してください。',
        count: 'ロットを指定した取引数',
        equal: '指定内容と参照番号は同じです。',
        different: '指定内容または参照番号に違いがあります。',
        carry: 'このロット指定を引き継ぐ',
        how: '設定で米国と対象年を選び、同じタイムゾーンの前年以前の保存済みレポートから「保存した数値と根拠」を開いてください。',
        history: '保存済みレポートを選ぶ',
        prior: '引き継ぐロット指定',
        carryHint:
          '保存した指定をすべて現在の取引履歴に適用します。当年の指定は任意です。以前の計算結果や残高はコピーされません。',
        without: '引き継がずにやり直す',
        source:
          '以前のロット指定を確認できませんでした。同じタイムゾーンの前年以前の米国レポートを選び、取引日を確認してください。',
        holdings: '年末の取得費の変化（通常 → 指定後）',
        same: '年末の取得費に変化はありません。',
        intro:
          '当年の取引を選び、記録に基づいてロットと数量を入力してください。手数料は除きます。指定は今回の計算だけに適用され、通常のレポートは変わりません。',
        caution:
          '候補には取得時の数量と取得費を表示します。取引時の残高は再計算時に確認します。指定の適否や記録の有効性は判定しません。',
        trade: '取引を選択',
        lot: '取得ロット',
        noLots:
          '取引日時までにこの口座で取得したロットがありません。取引履歴と期首残高を確認してください。',
        quantity: '指定数量',
        reference: '記録の参照番号',
        refHelp:
          '個人情報や認証情報は入力しないでください。参照番号は保存するレポートと ZIP に含まれます。',
        addLot: 'ロットを追加',
        remaining: '未指定の数量',
        over: '超過した数量',
        balanced: '指定数量と取引数量が一致しています。',
        enterQuantity: '各ロットに0より大きい数量を入力してください。',
        remove: '削除',
        preview: '指定内容を確認',
        results: '指定後の計算結果',
        short: '短期損益',
        long: '長期損益',
        basis: '取得費',
        gain: '損益',
        issues: '要確認の項目数',
        working: '確認中…',
        empty: '当年の売却・交換はありません。',
        changed:
          'レポートが変わったか、指定を確認できませんでした。ページを再読み込みして、再度確認してください。',
        invalid:
          '参照番号、ロットの重複、取引時の残高を確認してください。指定数量の合計は手数料を除いた取引数量と一致させてください。',
        unavailable: '米国のレポートと接続済みの API が必要です。設定と接続を確認してください。',
      }
    : {
        title: 'Identify lots for sales and swaps',
        back: 'Back to report',
        reuse: 'Reuse earlier lot selections',
        replay: 'Recalculate with saved lot selections',
        standard: 'Compare with standard calculation',
        exclusion: 'The current calculation excludes the saved lot selections.',
        replayInfo:
          'All saved lot selections were applied to the current ledger. Other inputs use the current workspace settings.',
        replayError:
          'Could not confirm the saved lot selections. Select US, the same year and time zone, then check the trade history.',
        count: 'Trades with selected lots',
        equal: 'The lot selections and record references match.',
        different: 'The lot selections or record references differ.',
        carry: 'Carry these lot selections forward',
        how: 'Choose US and the target year in Settings. In Saved reports, open Saved figures and evidence for an earlier US report with the same time zone.',
        history: 'Choose a saved report',
        prior: 'Earlier lot selections',
        carryHint:
          'All saved selections will be checked against the current ledger. You can add current-year trades or preview these selections alone. Earlier totals and balances are recalculated.',
        without: 'Start over without earlier selections',
        source:
          'Could not verify the earlier lot selections. Choose an earlier US report in the same time zone and check that the trade dates still belong to earlier years.',
        holdings: 'Year-end cost basis changes (standard → selected)',
        same: 'Year-end cost basis is unchanged.',
        intro:
          'Choose a trade from this year and enter the lots and quantities in your records. Exclude fees. Your choices apply to this calculation only. The standard report stays unchanged.',
        caution:
          'Candidates show original units and cost. The calculation checks the remaining balance at the time of the trade. It cannot establish whether your records meet identification requirements.',
        trade: 'Choose a trade',
        lot: 'Acquisition lot',
        noLots:
          'No matching acquisition was found in this wallet by the trade date. Check your transaction history and opening balances.',
        quantity: 'Selected quantity',
        reference: 'Record reference',
        refHelp:
          'Use a short reference without personal details or credentials. It will appear in the saved report and ZIP.',
        addLot: 'Add a lot',
        remaining: 'Still to allocate',
        over: 'Over by',
        balanced: 'Quantities match the trade amount.',
        enterQuantity: 'Enter a positive quantity for each lot.',
        remove: 'Remove',
        preview: 'Review selected lots',
        results: 'Calculation with selected lots',
        short: 'Short-term gain',
        long: 'Long-term gain',
        basis: 'Cost basis',
        gain: 'Gain',
        issues: 'Issues to review',
        working: 'Checking…',
        empty: 'No sales or swaps this year.',
        changed:
          'The report changed or the API could not confirm your selections. Reload and review before saving.',
        invalid:
          'Check the reference, duplicate lots and available units at the time of the trade. Quantities must add up to the trade amount excluding fees.',
        unavailable:
          'This requires a US report and a connected API. Check the settings and connection.',
      };
