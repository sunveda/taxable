import { exchangeManifest } from '../../lib/exchange-manifest';
import { coinbaseFills } from '@svdt/importers/coinbase-fills';
import { compareHistory } from '@svdt/importers/coinbase-overlap';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({ data }: MessageEvent<{ pages: File[]; history?: File }>) => {
  try {
    const bytes: ArrayBuffer[] = [];
    const read = await readWalletPages(data.pages, (page) => bytes.push(page));
    if ('error' in read) self.postMessage(read.error === 'files' ? { error: 'size' } : read);
    else {
      const fills = coinbaseFills(read.pages);
      if ('error' in fills) return self.postMessage(fills);
      const manifest = await exchangeManifest('coinbase-advanced-fills', bytes, fills.csv);
      const result = { ...fills, manifest };
      if (!data.history) return self.postMessage(result);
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
