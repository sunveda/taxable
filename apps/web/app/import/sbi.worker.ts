import { checkSbiFiles } from '../../lib/sbi-files';

self.onmessage = async ({ data }: MessageEvent<File[]>) => {
  self.postMessage(await checkSbiFiles(data));
};
