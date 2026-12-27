import { solanaHistory } from '@svdt/importers/solana';
import { lookupSolana } from '../../lib/solana-indexer';
type Input = { owner: string } & ({ online: true } | { online?: false; pages: string[] });
self.onmessage = async ({ data }: MessageEvent<Input>) => {
  try {
    if (data.online) {
      const result = await lookupSolana(data.owner, (progress) => self.postMessage(progress));
      self.postMessage(result);
    } else self.postMessage(solanaHistory(data.owner, data.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
