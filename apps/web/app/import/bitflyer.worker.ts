import { exchangeManifest } from '../../lib/exchange-manifest';
import {
  bitflyerExecutions,
  type BitflyerAsset,
  type ExecutionZone,
} from '@svdt/importers/bitflyer-executions';
import { readWalletPages } from '../../lib/wallet-pages';

self.onmessage = async ({
  data,
}: MessageEvent<{ files: File[]; asset: BitflyerAsset; zone: ExecutionZone }>) => {
  try {
    const bytes: ArrayBuffer[] = [];
    const read = await readWalletPages(data.files, (page) => bytes.push(page));
    if ('error' in read) return self.postMessage(read);
    const result = bitflyerExecutions(read.pages, data.asset, data.zone);
    if ('error' in result) return self.postMessage(result);
    const manifest = await exchangeManifest('bitflyer-executions', bytes, result.csv);
    self.postMessage({ ...result, manifest });
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
