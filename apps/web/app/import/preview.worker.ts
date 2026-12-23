import { previewImport, type PreviewInput } from '../../lib/preview-import';

self.onmessage = async ({ data }: MessageEvent<PreviewInput>) => {
  self.postMessage(await previewImport(data));
};
