import { coinbaseFills } from '@svdt/importers/coinbase-fills';
import { compareHistory } from '@svdt/importers/coinbase-overlap';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({ data }: MessageEvent<{ pages: File[]; history?: File }>) => {
  try {
    const read = await readWalletPages(data.pages);
    if ('error' in read) self.postMessage(read.error === 'files' ? { error: 'size' } : read);
    else {
      const result = coinbaseFills(read.pages);
      if (!data.history || 'error' in result) return self.postMessage(result);
      try {
        const history = await readWalletPages([data.history]);
        const comparison = 'error' in history ? null : compareHistory(result, history.pages[0]!);
        self.postMessage(comparison ? { ...result, comparison } : { error: 'history' });
      } catch {
        self.postMessage({ error: 'history' });
      }
    }
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
