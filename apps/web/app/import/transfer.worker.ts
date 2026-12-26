import { previewTransfers, type TransferInput } from '../../lib/preview-transfers';

self.onmessage = async ({ data }: MessageEvent<TransferInput>) => {
  self.postMessage(await previewTransfers(data));
};
