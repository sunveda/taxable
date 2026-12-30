import { krakenLedgerPages } from '@svdt/importers/kraken-ledger';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({ data }: MessageEvent<File[]>) => {
  try {
    const result = await readWalletPages(data);
    self.postMessage('error' in result ? result : krakenLedgerPages(result.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
