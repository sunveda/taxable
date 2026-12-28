import { previewBrokerStatement } from '../../lib/preview-broker-statement';

self.onmessage = async ({ data }: MessageEvent<{ file: File | null; year: number }>) => {
  self.postMessage(await previewBrokerStatement(data.file, data.year));
};
