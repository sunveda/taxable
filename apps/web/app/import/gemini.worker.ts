import { prepareGeminiWorkbook, type WorkbookResult } from '../../lib/gemini-workbook';
import { maxImportBytes } from '../../lib/upload-limits';

self.onmessage = async ({ data }: MessageEvent<File>) => {
  let result: WorkbookResult;
  try {
    result =
      data.size > maxImportBytes
        ? { ok: false, error: 'workbookSize' }
        : prepareGeminiWorkbook(new Uint8Array(await data.arrayBuffer()));
  } catch {
    result = { ok: false, error: 'workbookInvalid' };
  }
  self.postMessage(result);
};
