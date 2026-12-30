import { robinhoodHistory } from '@svdt/importers/robinhood';

import { readWalletPages } from '../../lib/wallet-pages';
import { exchangeManifest } from '../../lib/exchange-manifest';

self.onmessage = async ({ data }: MessageEvent<File[]>) => {
  try {
    const original: ArrayBuffer[] = [];
    const read = await readWalletPages(data, (bytes) => original.push(bytes));
    if ('error' in read) return self.postMessage(read.error === 'files' ? { error: 'size' } : read);
    const result = robinhoodHistory(read.pages);
    if ('error' in result) return self.postMessage(result);
    const manifest = await exchangeManifest('robinhood-orders', original, result.csv);
    self.postMessage({ ...result, manifest });
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
