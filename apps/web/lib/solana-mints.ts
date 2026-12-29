import type { SolanaEntry } from '@svdt/importers/solana';

type Account = NonNullable<SolanaEntry['tokenBalances']>['accounts'][number];

export function mintKey({
  mint,
  program,
  decimals,
}: Pick<Account, 'mint' | 'program' | 'decimals'>) {
  return [mint, program, decimals].join(':');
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
