import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { compareFixture, maxFixtureBytes } from './import-fixture';

// Bound the actual read, even if the file grows after stat.
async function read(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size || info.size > maxFixtureBytes) throw new Error();
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error();
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

async function run(paths: string[]) {
  const locate = paths[0] === '--locate';
  if (locate) paths = paths.slice(1);
  if (paths.length !== 2) return { status: 'invalid' } as const;
  try {
    return compareFixture(await read(paths[0]!), await read(paths[1]!), { locate });
  } catch {
    return { status: 'invalid' } as const;
  }
}
const result = await run(process.argv.slice(2));
console.log(JSON.stringify(result));
process.exitCode = result.status === 'structure_match' ? 0 : result.status === 'different' ? 1 : 2;
