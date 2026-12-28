import { base58, bech32, bech32m } from '@scure/base';
import { bitcoinAddress } from '@svdt/importers/bitcoin';

// Check only public mainnet address encoding. No key derivation or ownership checks.
async function valid(owner: string) {
  try {
    if (owner.startsWith('bc1')) {
      const taproot = owner.startsWith('bc1p');
      const codec = taproot ? bech32m : bech32;
      const { prefix, words } = codec.decode(owner);
      const size = codec.fromWords(words.slice(1)).length;
      return (
        prefix === 'bc' &&
        (taproot ? words[0] === 1 && size === 32 : words[0] === 0 && (size === 20 || size === 32))
      );
    }
    const bytes = base58.decode(owner);
    if (bytes.length !== 25 || (bytes[0] !== 0 && bytes[0] !== 5)) return false;
    const first = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes.subarray(0, 21)));
    const check = new Uint8Array(await crypto.subtle.digest('SHA-256', first));
    return bytes.slice(21).every((b, i) => b === check[i]);
  } catch {
    return false;
  }
}

type CheckedWallet =
  | { owners: string[] }
  | { error: 'walletLimit' | 'walletEntry' | 'walletUnavailable'; entry: number };

export async function checkBitcoinWallet(
  text: string,
  limit: 20 | 256,
  signal: AbortSignal,
): Promise<CheckedWallet> {
  const owners = new Set<string>();
  for (const [index, token] of text.trim().split(/\s+/).entries()) {
    signal.throwIfAborted();
    const entry = index + 1;
    const owner = bitcoinAddress(token);
    if (!owner) return { error: 'walletEntry', entry };
    if (owners.has(owner)) continue;
    if (owners.size >= limit) return { error: 'walletLimit', entry };
    if (!owner.startsWith('bc1') && !globalThis.crypto?.subtle)
      return { error: 'walletUnavailable', entry };
    const ok = await valid(owner);
    signal.throwIfAborted();
    if (!ok) return { error: 'walletEntry', entry };
    owners.add(owner);
  }
  return { owners: [...owners] };
}
