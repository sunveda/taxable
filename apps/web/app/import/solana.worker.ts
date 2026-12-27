import { solanaHistory } from '@svdt/importers/solana';
self.onmessage = ({ data }: MessageEvent<{ owner: string; pages: string[] }>) => {
  try {
    self.postMessage(solanaHistory(data.owner, data.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
