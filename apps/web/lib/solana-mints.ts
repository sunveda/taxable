import type { SolanaEntry } from '@svdt/importers/solana';

type Account = NonNullable<SolanaEntry['tokenBalances']>['accounts'][number];

export function mintKey({
  mint,
  program,
  decimals,
}: Pick<Account, 'mint' | 'program' | 'decimals'>) {
  return [mint, program, decimals].join(':');
}

export const balanceChanges = [
  'increase',
  'decrease',
  'unchanged',
  'beforeOnly',
  'afterOnly',
] as const;
type Change = (typeof balanceChanges)[number];

// The importer supplies canonical signed integer strings only for a verified pair.
function changeOf(account: Account): Change | undefined {
  if (account.deltaRaw === undefined) {
    if (account.beforeRaw === undefined && account.afterRaw !== undefined) return 'afterOnly';
    if (account.beforeRaw !== undefined && account.afterRaw === undefined) return 'beforeOnly';
    return;
  }
  if (account.deltaRaw === '0') return 'unchanged';
  return account.deltaRaw.startsWith('-') ? 'decrease' : 'increase';
}

export function changeCounts(
  entries: readonly Pick<SolanaEntry, 'signature' | 'tokenBalances'>[],
  mintId: string,
) {
  const counts: Record<Change, number> = {
    increase: 0,
    decrease: 0,
    unchanged: 0,
    beforeOnly: 0,
    afterOnly: 0,
  };
  for (const { tokenBalances } of entries) {
    if (!tokenBalances) continue;
    // The importer deduplicates signatures. Count a transaction once per outcome.
    const seen = new Set<Change>();
    for (const account of tokenBalances.accounts) {
      if (mintId && mintKey(account) !== mintId) continue;
      const change = changeOf(account);
      if (change) seen.add(change);
    }
    for (const change of seen) counts[change]++;
  }
  return counts;
}

export function matchesToken(
  account: Account,
  signature: string,
  query: string,
  mintId: string,
  change: string,
) {
  if (mintId && mintKey(account) !== mintId) return false;
  if (change && changeOf(account) !== change) return false;
  const term = query.trim();
  return (
    !term ||
    signature.includes(term) ||
    account.account.includes(term) ||
    account.mint.includes(term)
  );
}

type Activity = Pick<Account, 'mint' | 'program' | 'decimals'> & {
  signatures: Set<string>;
  increases: bigint;
  decreases: bigint;
  unchanged: number;
  paired: number;
  unpaired: number;
};

// Only the importer can pair balances. A missing side has no implied value.
export function mintActivity(entries: readonly Pick<SolanaEntry, 'signature' | 'tokenBalances'>[]) {
  const groups = new Map<string, Activity>();
  for (const { signature, tokenBalances } of entries) {
    if (!tokenBalances) continue;
    for (const account of tokenBalances.accounts) {
      const id = mintKey(account);
      const { mint, program, decimals, deltaRaw } = account;
      let group = groups.get(id);
      if (!group) {
        group = {
          mint,
          program,
          decimals,
          signatures: new Set(),
          increases: 0n,
          decreases: 0n,
          unchanged: 0,
          paired: 0,
          unpaired: 0,
        };
        groups.set(id, group);
      }
      group.signatures.add(signature);
      if (deltaRaw === undefined) {
        group.unpaired++;
        continue;
      }
      group.paired++;
      const delta = BigInt(deltaRaw);
      if (delta > 0n) group.increases += delta;
      else if (delta < 0n) group.decreases -= delta;
      else group.unchanged++;
    }
  }
  return groups;
}
