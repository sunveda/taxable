import { etherHistory } from '@svdt/importers/ether';
self.onmessage = ({ data }: MessageEvent<{ owner: string; pages: string[] }>) => {
  try {
    self.postMessage(etherHistory(data.owner, data.pages));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
