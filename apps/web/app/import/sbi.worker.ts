import { checkSbiFiles, type SbiColumns } from '../../lib/sbi-files';

self.onmessage = async ({ data }: MessageEvent<{ files: File[]; columns?: SbiColumns }>) => {
  self.postMessage(await checkSbiFiles(data.files, data.columns));
};
