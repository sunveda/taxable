import { lstat, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';

const mib = 1024 * 1024;
// The API accepts 1 MiB per upload. Allow room for the normalized fields,
// their JSON escaping and the comparison metadata for up to 2,000 rows.
const limits = { 'baseline.csv': mib, 'comparison.csv': mib, 'comparison.json': 5 * mib };
type Name = keyof typeof limits;

async function readBounded(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error();
    const bytes = await buffer(file.createReadStream({ autoClose: false, end: limit }));
    if (bytes.length !== stat.size) throw new Error();
    return bytes;
  } finally {
    await file.close();
  }
}

async function readZip(path: string) {
  const zip = await fromBufferPromise(await readBounded(path, 8 * mib), {
    strictFileNames: true,
    validateEntrySizes: true,
  });
  try {
    if (zip.entryCount !== Object.keys(limits).length) throw new Error();
    const files = new Map<string, Buffer>();
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (
        !Object.hasOwn(limits, name) ||
        files.has(name) ||
        (type !== 0 && type !== 0o100000) ||
        (entry.externalFileAttributes & 0x10) !== 0 ||
        entry.isEncrypted() ||
        !entry.fileNameRaw.equals(Buffer.from(name)) ||
        entry.uncompressedSize > limits[name as Name]
      )
        throw new Error();
      const local = await zip.readLocalFileHeaderPromise(entry);
      if (
        !local.fileName.equals(entry.fileNameRaw) ||
        local.compressionMethod !== entry.compressionMethod ||
        local.generalPurposeBitFlag !== entry.generalPurposeBitFlag ||
        // With a data descriptor the local checksum and sizes can be omitted.
        ((local.generalPurposeBitFlag & 8) === 0 &&
          (local.crc32 !== entry.crc32 ||
            local.compressedSize !== entry.compressedSize ||
            local.uncompressedSize !== entry.uncompressedSize))
      )
        throw new Error();
      // yauzl checks the actual expanded size against the bounded declaration while streaming.
      const bytes = await buffer(await zip.openReadStreamPromise(entry));
      if (crc32(bytes) !== entry.crc32) throw new Error();
      files.set(name, bytes);
    }
    return files;
  } finally {
    zip.close();
  }
}

export async function comparisonFiles(path: string) {
  const stat = await lstat(path).catch(() => null);
  if (stat?.isDirectory()) {
    return async (name: Name) => {
      try {
        return await readBounded(join(path, name), limits[name]);
      } catch {
        throw new Error('Expected a readable regular file within the size limit for ' + name + '.');
      }
    };
  }
  if (!stat?.isFile()) throw new Error('Expected a regular file or a comparison directory.');
  try {
    const files = await readZip(path);
    return (name: Name) => files.get(name)!;
  } catch {
    throw new Error('Invalid statement comparison ZIP.');
  }
}
