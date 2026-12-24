import Link from 'next/link';
import type { Issue } from '../../lib/api-types';
import { t, type Lang } from '../../lib/i18n';
import { canFilterFixes } from '../source-links';

// Tag the ID so that a literal asset called "none" stays distinct from a null asset.
export function assetKey(asset: Issue['asset']) {
  // Native forms normalize line breaks. Escape them and literal backslashes distinctly.
  return asset == null ? 'none' : 'id:' + JSON.stringify(asset).slice(1, -1);
}

export function validAssetKey(key: unknown): key is string {
  return (
    key === 'none' ||
    (typeof key === 'string' && key.startsWith('id:') && canFilterFixes(key.slice(3)))
  );
}

export function issueAssets(issues: Issue[], lang: Lang, selected?: string) {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const key = assetKey(issue.asset);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  const empty = t(lang).fixes.noAsset;
  return Array.from(counts, ([key, count]) => ({
    key,
    count,
    label: key === 'none' ? empty : key.slice(3),
  }));
}

export function IssueAssetLinks({ issues, lang }: { issues: Issue[]; lang: Lang }) {
  if (!issues.length) return null;
  const heading = t(lang).fixes.byAsset;
  return (
    <details className="issue-assets">
      <summary>
        {heading} ({issues.length})
      </summary>
      <nav className="issue-types" aria-label={heading}>
        {issueAssets(issues, lang).map(({ key, count, label }) => (
          <Link key={key} href={{ pathname: '/fixes', query: { asset: key } }} prefetch={false}>
            <bdi>{label}</bdi> <strong>{count}</strong>
          </Link>
        ))}
      </nav>
    </details>
  );
}
