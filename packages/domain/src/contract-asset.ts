import type { AssetId } from './ledger';

const EVM_TOKEN = /^eip155:(?:0|[1-9][0-9]{0,31})\/erc20:0x[0-9a-fA-F]{40}$/;
const SOLANA_TOKEN = /^solana:[1-9A-HJ-NP-Za-km-z]{32}\/token:([1-9A-HJ-NP-Za-km-z]{32,44})$/;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Parse the two chain-qualified fungible token forms supported by the canonical CSV. */
export function contractAssetId(raw: string): AssetId | null {
  if (EVM_TOKEN.test(raw)) return raw.toLowerCase();
  const mint = SOLANA_TOKEN.exec(raw)?.[1];
  if (!mint) return null;

  // A Solana mint is a 32-byte key. Each leading '1' encodes an additional zero byte.
  let value = 0n;
  for (const char of mint) value = value * 58n + BigInt(BASE58.indexOf(char));
  const leadingZeros = mint.match(/^1*/)?.[0].length ?? 0;
  const bytes = value === 0n ? 0 : Math.ceil(value.toString(16).length / 2);
  return bytes + leadingZeros === 32 ? raw : null;
}

/** User decisions keyed by canonical contract asset ID. */
export type ReceiptTokenRules = Record<AssetId, 'allow' | 'deny'>;
