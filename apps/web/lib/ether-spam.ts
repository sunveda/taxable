import type { EtherEntry } from '@svdt/importers/ether';

export const minimumOthers = 10;
export type Decision = 'auto' | 'keep' | 'spam';

type Token = {
  asset: string;
  receipts: number;
  incomingOnly: boolean;
  complete: boolean;
  others: number;
};

export function tokenEvidence(
  entries: readonly Pick<EtherEntry, 'receipt' | 'otherRecipients' | 'counterparty'>[],
) {
  const tokens = new Map<string, Token>();
  const complete = entries.every((e) => !!e.receipt);
  const contacted = new Set<string>();
  for (const { receipt, otherRecipients, counterparty } of entries) {
    if (!receipt) continue;
    if (receipt.payer === 'wallet') contacted.add('1:' + counterparty);
    for (const { asset, receivedRaw, sentRaw } of receipt.movements) {
      const others = otherRecipients?.[asset] ?? 0;
      const token = tokens.get(asset) ?? {
        asset,
        complete,
        receipts: 0,
        incomingOnly: true,
        others,
      };
      token.receipts++;
      token.others = Math.min(token.others, others);
      token.incomingOnly &&= receipt.payer === 'other' && receivedRaw !== '0' && sentRaw === '0';
      tokens.set(asset, token);
    }
  }
  for (const token of tokens.values()) if (contacted.has(token.asset)) token.incomingOnly = false;
  return [...tokens.values()];
}

export function reviewTokens(tokens: readonly Token[], decisions: ReadonlyMap<string, Decision>) {
  return tokens.map((token) => {
    const decision = decisions.get(token.asset) ?? 'auto';
    const candidate = token.complete && token.incomingOnly && token.others >= minimumOthers;
    return {
      ...token,
      decision,
      candidate,
      spam: decision === 'auto' ? candidate : decision === 'spam',
    };
  });
}
