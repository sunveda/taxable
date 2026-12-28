import type { IssueKind } from '@svdt/tax-engine';
import Link from 'next/link';
import type { Issue } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';

type Category = IssueKind | 'other';

const labels = {
  missing_price: { en: 'Missing price', ja: '時価不明' },
  missing_basis: { en: 'Missing cost basis', ja: '取得価額不明' },
  missing_acquisition_date: { en: 'Missing acquisition date', ja: '取得日不明' },
  negative_balance: { en: 'Insufficient balance', ja: '残高不足' },
  unmatched_withdrawal: { en: 'Unmatched withdrawal', ja: '入庫と照合できない出庫' },
  method_not_allowed: { en: 'Unsupported method', ja: '利用できない計算方法' },
  opening_position_mismatch: { en: 'Opening balance mismatch', ja: '期首残高の不一致' },
  opening_position_order: { en: 'Late opening balance', ja: '期首残高の日付' },
  basis_currency_mismatch: { en: 'Cost basis currency mismatch', ja: '取得価額の通貨の不一致' },
  unsupported_history_year: { en: 'Unsupported year', ja: '未対応の年分' },
  orphaned_override: { en: 'Missing correction target', ja: '修正対象の取引なし' },
  invalid_override: { en: 'Unapplied correction', ja: '適用できない修正' },
  other: { en: 'Other issues', ja: 'その他の項目' },
} satisfies Record<Category, Record<Lang, string>>;

export function isCategory(value: unknown): value is Category {
  return typeof value === 'string' && Object.hasOwn(labels, value);
}

// API versions may introduce new kinds. Never copy an arbitrary kind into a link.
export function issueLabel(kind: string, lang: Lang) {
  return labels[isCategory(kind) ? kind : 'other'][lang];
}

export function categoryOf(issue: Issue): Category {
  return isCategory(issue.kind) ? issue.kind : 'other';
}

// Map insertion order keeps the category of the highest ranked issue first.
export function issueTypes(issues: Issue[], lang: Lang, selected?: Category) {
  const counts = new Map<Category, number>();
  for (const issue of issues) {
    const kind = categoryOf(issue);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  // A bookmarked category can become empty after a correction or year change.
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  return Array.from(counts, ([kind, count]) => ({ kind, count, label: labels[kind][lang] }));
}

export function IssueTypeLinks({ issues, lang }: { issues: Issue[]; lang: Lang }) {
  if (!issues.length) return null;
  return (
    <nav className="issue-types" aria-label={t(lang).fixes.issueType}>
      {issueTypes(issues, lang).map(({ kind, count, label }) => (
        <Link key={kind} href={'/fixes?kind=' + kind} prefetch={false}>
          {label} <strong>{count}</strong>
        </Link>
      ))}
    </nav>
  );
}
