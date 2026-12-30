import { exchangeManifest } from '../../lib/exchange-manifest';
import { krakenLedgerPages } from '@svdt/importers/kraken-ledger';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({ data }: MessageEvent<File[]>) => {
  try {
    const bytes: ArrayBuffer[] = [];
    const read = await readWalletPages(data, (page) => bytes.push(page));
    if ('error' in read) return self.postMessage(read);
    const result = krakenLedgerPages(read.pages);
    if ('error' in result) return self.postMessage(result);
    const manifest = await exchangeManifest('kraken-ledgers', bytes, result.csv);
    self.postMessage({ ...result, manifest });
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
