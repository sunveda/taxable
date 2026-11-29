import { rulePacks } from '@svdt/rule-packs';
import type { Calculation } from '../../lib/api-types';

export function RuleCitations({ pack, ids }: { pack: Calculation['rulePack']; ids: string[] }) {
  const catalog = rulePacks[pack.id];
  return ids.map((id) => {
    const rule = catalog?.version === pack.version ? catalog.rules[id] : undefined;
    return (
      <li key={id}>
        {rule ? (
          <>
            {rule.summary}{' '}
            {rule.url ? (
              <a href={rule.url} target="_blank" rel="noreferrer">
                {rule.source}
              </a>
            ) : (
              rule.source
            )}
          </>
        ) : (
          <code>{id}</code>
        )}
      </li>
    );
  });
}
