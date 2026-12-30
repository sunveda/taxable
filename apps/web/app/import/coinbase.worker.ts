import { coinbaseFills } from '@svdt/importers/coinbase-fills';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({ data }: MessageEvent<File[]>) => {
  try {
    const read = await readWalletPages(data);
    if ('error' in read) self.postMessage(read.error === 'files' ? { error: 'size' } : read);
    else self.postMessage(coinbaseFills(read.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
