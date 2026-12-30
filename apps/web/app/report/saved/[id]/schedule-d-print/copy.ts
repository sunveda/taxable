import type { Lang } from '../../../../../lib/i18n';

export const scheduleCopy = (lang: Lang) =>
  lang === 'ja'
    ? {
        title: '2025年 Schedule D 転記先の確認用資料',
        warning:
          '申告には使えません。保存済みの対象明細のみを集計しています。所得の合計や納税額ではありません。台帳の合計との重複にご注意ください。',
        unavailable: '保存された明細と集計の対応を確認できませんでした。',
        statement: '選択した取引報告書の下書き',
        proposals: '取得費の修正案（コード B）',
        verify: '台帳の取得費が正しいと確認できた場合に限る試算です。上の小計には含まれません。',
        confirmed: '本人が未報告と確認した売却の下書き',
        needsReview: '要確認のため除外した報告書の行数',
        excluded: '報告済み、確認待ち、または要確認のため除外した売却件数',
        inspect: '内訳を確認',
        back: '小計に戻る',
        lineNumber: '取引報告書の行',
        disposal: '処分ID',
        invalid: '選択した小計またはページを表示できません。',
        previous: '前のページ',
        next: '次のページ',
        account: '口座',
        rows: '明細数',
        adjustment: '調整額',
        box: '区分',
        line: '行',
        draft: '確認用',
        empty: '該当する下書きの明細はありません。',
        guide: '2025年の米国国税庁様式を確認',
      }
    : {
        title: '2025 Schedule D line reference',
        warning:
          'Review copy only. These subtotals cover only the selected records. Do not add them to ledger totals or file this worksheet.',
        unavailable: 'Could not verify the saved worksheet coverage and subtotals.',
        statement: 'Selected statement drafts',
        proposals: 'Proposed basis corrections (code B)',
        verify:
          'These separate estimates assume the ledger basis is correct. Verify it before using the proposed correction.',
        confirmed: 'Sales confirmed absent from broker forms',
        needsReview: 'Statement rows excluded for review',
        excluded: 'Sales excluded as reported, awaiting confirmation or needing review',
        inspect: 'Inspect entries',
        back: 'Back to subtotal',
        lineNumber: 'Statement line',
        disposal: 'Disposal ID',
        invalid: 'The requested subtotal or page is unavailable.',
        previous: 'Previous page',
        next: 'Next page',
        account: 'Account',
        rows: 'Rows',
        adjustment: 'Adjustment',
        box: 'Box',
        line: 'Line',
        draft: 'Draft',
        empty: 'No draft rows in this group.',
        guide: 'Check the 2025 IRS forms',
      };
