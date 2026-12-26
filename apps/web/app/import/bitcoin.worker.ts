import { bitcoinHistory } from '@svdt/importers/bitcoin';
import type { BitcoinInput } from '../../lib/bitcoin-files';

self.onmessage = ({ data }: MessageEvent<BitcoinInput>) => {
  try {
    self.postMessage(bitcoinHistory(data.addresses, data.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
