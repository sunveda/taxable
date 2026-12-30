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
  const flags = paths.slice(0, -2);
  const prefix = '--review-columns=';
  const listPrefix = '--list-retained=';
  const pages = flags.filter((flag) => flag.startsWith(listPrefix));
  const columns = flags.filter((flag) => flag.startsWith(prefix));
  if (
    paths.length < 2 ||
    flags.some(
      (flag) =>
        flag !== '--locate' &&
        flag !== '--check-redaction' &&
        !flag.startsWith(prefix) &&
        !flag.startsWith(listPrefix),
    ) ||
    columns.length > 1 ||
    pages.length > 1 ||
    new Set(flags).size !== flags.length ||
    paths.slice(-2).some((path) => path.startsWith('--'))
  )
    return { status: 'invalid' } as const;
  const [original, candidate] = paths.slice(-2);
  const locate = flags.includes('--locate');
  const checkRedaction = flags.includes('--check-redaction');
  const start = pages[0]?.slice(listPrefix.length);
  if (
    start !== undefined &&
    (!checkRedaction || !/^[1-9][0-9]*$/.test(start) || !Number.isSafeInteger(Number(start)))
  )
    return { status: 'invalid' } as const;
  const positions = columns[0]?.slice(prefix.length).split(',');
  if (positions && (!checkRedaction || positions.some((value) => !/^[1-9][0-9]*$/.test(value))))
    return { status: 'invalid' } as const;
  try {
    return compareFixture(await read(original!), await read(candidate!), {
      locate,
      checkRedaction,
      ...(start !== undefined && { retainedFrom: Number(start) }),
      ...(positions && { reviewColumns: positions.map(Number) }),
    });
  } catch {
    return { status: 'invalid' } as const;
  }
}
const result = await run(process.argv.slice(2));
console.log(JSON.stringify(result));
process.exitCode = { structure_match: 0, different: 1, invalid: 2, review_required: 3 }[
  result.status
];
