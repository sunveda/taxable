import { mapCsv, type MappingInput } from '../../lib/csv-mapper';

self.onmessage = async ({ data }: MessageEvent<MappingInput>) => {
  self.postMessage(await mapCsv(data));
};
