import { robinhoodHistory } from '@svdt/importers/robinhood';

self.onmessage = ({ data }: MessageEvent<string[]>) => {
  try {
    self.postMessage(robinhoodHistory(data));
  } catch {
    self.postMessage({ error: 'failed' });
  }
};
