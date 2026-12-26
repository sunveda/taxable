import Link from 'next/link';
import type { Issue } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import { canFilterFixes } from '../source-links';

type Field = 'asset' | 'wallet';

// Missing wallet information applies only to balance warnings. Other kinds
// must never be included in the "no wallet recorded" group.
export function groupKey(issue: Issue, field: Field) {
  if (field === 'wallet' && issue.kind !== 'negative_balance') return null;
  const id = field === 'asset' ? issue.asset : issue.params['accountId'];
  // Preserve literal "none", line breaks and backslashes through native GET forms.
  return !id ? 'none' : 'id:' + JSON.stringify(id).slice(1, -1);
}

export function validGroupKey(key: unknown): key is string {
  return (
    key === 'none' ||
    (typeof key === 'string' && key.startsWith('id:') && canFilterFixes(key.slice(3)))
  );
}

export function issueGroups(issues: Issue[], lang: Lang, field: Field, selected?: string) {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const key = groupKey(issue, field);
    if (key === null) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  const copy = t(lang).fixes;
  const empty = field === 'wallet' ? copy.noWallet : copy.noAsset;
  return Array.from(counts, ([key, count]) => ({
    key,
    count,
    label: key === 'none' ? empty : key.slice(3),
  }));
}

type GroupProps = { issues: Issue[]; lang: Lang };

export function IssueAssetLinks(props: GroupProps) {
  return <GroupLinks {...props} field="asset" />;
}

export function BalanceWalletLinks(props: GroupProps) {
  return <GroupLinks {...props} field="wallet" />;
}

function GroupLinks({ issues, lang, field }: GroupProps & { field: Field }) {
  const groups = issueGroups(issues, lang, field);
  if (!groups.length) return null;
  const copy = t(lang).fixes;
  const heading = field === 'asset' ? copy.byAsset : copy.byWallet;
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return (
    <details className="issue-assets">
      <summary>
        {heading} ({total})
      </summary>
      {field === 'wallet' && <p className="small muted">{copy.walletHint}</p>}
      <nav className="issue-types" aria-label={heading}>
        {groups.map(({ key, count, label }) => (
          <Link key={key} href={{ pathname: '/fixes', query: { [field]: key } }} prefetch={false}>
            <bdi>{label}</bdi> <strong>{count}</strong>
          </Link>
        ))}
      </nav>
    </details>
  );
}
